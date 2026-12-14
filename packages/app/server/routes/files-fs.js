// Filesystem mutation + browse + editor + OS-open routes (moved verbatim from server.js handleRequest).
import {
  existsSync, statSync, lstatSync, readdirSync, mkdirSync, writeFileSync,
  realpathSync, renameSync, rmSync, unlinkSync, cpSync, copyFileSync,
} from 'node:fs';
import { join, dirname, basename, resolve, sep } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { bumpWorkspacesVersion, isReadAllowed } from '../lib/file-access-policy.js';
import { isPathContained, validateImportDir, renameSyncWithRetry } from '../lib/file-api.js';
import { normalizeSortParams, compareEntries } from '../lib/file-sort.js';
import { reportSwallowed } from '../lib/error-report.js';
import { isAdminReq } from '../lib/is-admin.js';
import { isSameOriginBrowserRequest } from '../lib/same-origin.js';
import { viewRootOrReply } from '../lib/view-root.js';
import { extractZipToDir } from '../lib/archive-extract.js';
import { revealInOs, openTerminalAt } from '../lib/os-open.js';
import { loadWorkspaces } from '../workspace-registry.js';
import { listLivePtys } from '../pty-manager.js';
import { PROFILE_PATH, _projectName, _logDir } from '../interceptor.js';
import { LOG_DIR, getClaudeConfigDir } from '../../findcc.js';

// Project-scoped file operations resolve the viewed project via the shared
// viewRootOrReply (?project=, or POST body {project}/{instance}). Mutations
// still enforce realpath containment in that root before touching the disk.
// SYNCHRONOUS: the affected handlers were sync before multi-project and their
// tests assert on res immediately after the call.
function _viewRootOrReply(req, res, parsedUrl, bodyProject, bodyInstance) {
  return viewRootOrReply(req, res, parsedUrl, {
    boundCwd: process.env.CCV_PROJECT_DIR || process.cwd(),
    loadWorkspaces,
    listLivePtys,
    bodyProject,
    bodyInstance,
  });
}

function upload(req, res, parsedUrl, isLocal, deps) {
  const contentType = req.headers['content-type'] || '';
  const boundaryMatch = contentType.match(/boundary=(.+)/);
  if (!boundaryMatch) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Missing boundary' }));
    return;
  }
  const MAX_UPLOAD = 100 * 1024 * 1024; // 100MB
  const contentLength = parseInt(req.headers['content-length'] || '0', 10);
  if (contentLength > MAX_UPLOAD) {
    res.writeHead(413, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'File too large (max 100MB)' }));
    return;
  }
  const boundary = boundaryMatch[1];
  const chunks = [];
  let totalSize = 0;
  let aborted = false;
  req.on('data', chunk => {
    totalSize += chunk.length;
    if (totalSize > MAX_UPLOAD) {
      aborted = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'File too large (max 100MB)' }));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (aborted) return;
    try {
      const buf = Buffer.concat(chunks);
      // Find the first part's headers and body
      const headerEnd = buf.indexOf('\r\n\r\n');
      if (headerEnd === -1) throw new Error('Malformed multipart');
      const headerStr = buf.slice(0, headerEnd).toString();
      const nameMatch = headerStr.match(/filename="([^"]+)"/);
      if (!nameMatch) throw new Error('No filename');
      // sanitize: 只过 null byte + 控制字符 + 路径分隔符（真正会破坏 fs 调用的字符）；
      // Windows 非法字符 <>:"|?* 在 Unix 合法（ISO 时间戳 10:30:45.log、name:v1.txt 等常见），
      // 不做跨平台代理过滤，让 writeFileSync 在 Windows 上自行抛错即可。
      const originalName = nameMatch[1].replace(/[\x00-\x1f/\\]/g, '_');
      // Windows 保留设备名守卫（/api/upload-image）——见 WINDOWS_RESERVED_NAMES 注释。
      {
        const base = originalName.split('.')[0].trim().toLowerCase();
        if (deps.WINDOWS_RESERVED_NAMES.test(base)) {
          throw new Error('Reserved filename not allowed');
        }
      }
      const bodyStart = headerEnd + 4;
      // Find the closing boundary
      const closingBoundary = Buffer.from('\r\n--' + boundary);
      const bodyEnd = buf.indexOf(closingBoundary, bodyStart);
      const fileData = bodyEnd !== -1 ? buf.slice(bodyStart, bodyEnd) : buf.slice(bodyStart);
      // Windows 没有 /tmp，走 os.tmpdir() (%TEMP%)；POSIX 保留 /tmp/cc-viewer-uploads/
      // 以兼容 1.6.245 PR #81 的 macOS allowlist 修复（/private/tmp 双 realpath）。
      const uploadDir = process.platform === 'win32' ? join(tmpdir(), 'cc-viewer-uploads') : '/tmp/cc-viewer-uploads';
      mkdirSync(uploadDir, { recursive: true });
      bumpWorkspacesVersion();
      // Unique filename: prepend timestamp to avoid silent overwrite
      const ts = Date.now();
      const dotIdx = originalName.lastIndexOf('.');
      const uniqueName = dotIdx > 0
        ? `${originalName.slice(0, dotIdx)}-${ts}${originalName.slice(dotIdx)}`
        : `${originalName}-${ts}`;
      const savePath = join(uploadDir, uniqueName);
      writeFileSync(savePath, fileData);
      // 持久化副本到 ~/.claude/cc-viewer/${project}/images/，避免 /tmp 清理后丢失
      let persistPath = null;
      try {
        const pName = _projectName || 'default';
        const persistDir = join(getClaudeConfigDir(), 'cc-viewer', pName, 'images');
        mkdirSync(persistDir, { recursive: true });
        persistPath = join(persistDir, uniqueName);
        writeFileSync(persistPath, fileData);
      } catch { }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, path: savePath, persistPath }));
    } catch (err) {
      console.error('upload error:', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Upload failed' }));
    }
  });
}

function importFile(req, res, parsedUrl, isLocal, deps) {
  const contentType = req.headers['content-type'] || '';
  const boundaryMatch = contentType.match(/boundary=(.+)/);
  if (!boundaryMatch) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Missing boundary' }));
    return;
  }
  // Reuse the parsedUrl that handleRequest already validated: req.headers.host may be a
  // malformed value llhttp accepts but URL parsing rejects, and a fresh new URL() here
  // would throw synchronously inside dispatch → unhandled rejection.
  const dir = parsedUrl.searchParams.get('dir') || '';
  // 在 mkdirSync 之前纯字符串校验，防 symlink 副作用目录被创建在项目外
  const dirCheck = validateImportDir(dir);
  if (!dirCheck.ok) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: dirCheck.error }));
    return;
  }
  const MAX_UPLOAD = 100 * 1024 * 1024; // 100MB
  const contentLength = parseInt(req.headers['content-length'] || '0', 10);
  if (contentLength > MAX_UPLOAD) {
    res.writeHead(413, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'File too large (max 100MB)' }));
    return;
  }
  const boundary = boundaryMatch[1];
  const chunks = [];
  let totalSize = 0;
  let aborted = false;
  req.on('data', chunk => {
    totalSize += chunk.length;
    if (totalSize > MAX_UPLOAD) {
      aborted = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'File too large (max 100MB)' }));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on('end', () => {
    if (aborted) return;
    try {
      const cwd = _viewRootOrReply(req, res, parsedUrl);
      if (!cwd) return;
      const targetDir = join(cwd, dir);
      const realCwd = realpathSync(cwd);
      let cursor = targetDir;
      const missing = [];
      while (!existsSync(cursor)) {
        missing.unshift(basename(cursor));
        const parent = dirname(cursor);
        if (parent === cursor) break;
        cursor = parent;
      }
      const realAncestor = realpathSync(cursor);
      if (realAncestor !== realCwd && !realAncestor.startsWith(realCwd + sep)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Path traversal not allowed' }));
        return;
      }
      // Create only after the nearest existing ancestor is known to be inside
      // the view; mkdir first would let an escaping symlink create outside dirs.
      for (const segment of missing) {
        cursor = join(cursor, segment);
        mkdirSync(cursor);
      }
      const realDir = realpathSync(targetDir);
      if (realDir !== realCwd && !realDir.startsWith(realCwd + sep)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Path traversal not allowed' }));
        return;
      }
      const buf = Buffer.concat(chunks);
      const headerEnd = buf.indexOf('\r\n\r\n');
      if (headerEnd === -1) throw new Error('Malformed multipart');
      const headerStr = buf.slice(0, headerEnd).toString();
      const nameMatch = headerStr.match(/filename="([^"]+)"/);
      if (!nameMatch) throw new Error('No filename');
      // sanitize 与 /api/upload 一致：只过真正有害的字符，保留 Unix 合法 : " < > | ? * 等
      const originalName = nameMatch[1].replace(/[\x00-\x1f/\\]/g, '_');
      // Windows 保留设备名守卫（见 WINDOWS_RESERVED_NAMES 注释）。
      {
        const base = originalName.split('.')[0].trim().toLowerCase();
        if (deps.WINDOWS_RESERVED_NAMES.test(base)) {
          throw new Error('Reserved filename not allowed');
        }
      }
      const bodyStart = headerEnd + 4;
      const closingBoundary = Buffer.from('\r\n--' + boundary);
      const bodyEnd = buf.indexOf(closingBoundary, bodyStart);
      const fileData = bodyEnd !== -1 ? buf.slice(bodyStart, bodyEnd) : buf.slice(bodyStart);
      // Resolve unique filename via exclusive write (wx)；避免并发 TOCTOU 覆盖
      const dotIdx = originalName.lastIndexOf('.');
      const stem = dotIdx > 0 ? originalName.slice(0, dotIdx) : originalName;
      const ext = dotIdx > 0 ? originalName.slice(dotIdx) : '';
      let finalName = originalName;
      let savePath = join(realDir, finalName);
      let counter = 1;
      let written = false;
      // 最多重试 10000 次（极端场景保底）；耗尽后必须显式抛错，防止返回虚假成功
      while (counter < 10001) {
        try {
          writeFileSync(savePath, fileData, { flag: 'wx' });
          written = true;
          break;
        } catch (e) {
          if (e && e.code === 'EEXIST') {
            finalName = `${stem}-${counter}${ext}`;
            savePath = join(realDir, finalName);
            counter++;
            continue;
          }
          throw e;
        }
      }
      if (!written) throw new Error('Too many filename conflicts');
      const relPath = dir ? `${dir}/${finalName}` : finalName;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, name: finalName, relPath }));
    } catch (err) {
      console.error('import-file error:', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Import failed' }));
    }
  });
}

function browseDir(req, res, parsedUrl) {
  try {
    const dirPath = parsedUrl.searchParams.get('path') || homedir();
    if (!existsSync(dirPath) || !statSync(dirPath).isDirectory()) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid directory' }));
      return;
    }
    const entries = readdirSync(dirPath, { withFileTypes: true });
    const dirs = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.') && entry.name !== '.') continue;
      const fullPath = join(dirPath, entry.name);
      let hasGit = false;
      try { hasGit = existsSync(join(fullPath, '.git')); } catch {}
      dirs.push({ name: entry.name, path: fullPath, hasGit });
    }
    dirs.sort((a, b) => {
      if (a.hasGit !== b.hasGit) return a.hasGit ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    const parent = join(dirPath, '..');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ current: dirPath, parent: parent !== dirPath ? parent : null, dirs }));
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err.message }));
  }
}

async function files(req, res, parsedUrl, isLocal, deps) {
  const reqPath = parsedUrl.searchParams.get('path') || '.';
  // 安全校验：拒绝绝对路径和 .. 路径穿越
  if (reqPath.startsWith('/') || reqPath.includes('..')) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid path' }));
    return;
  }
  const cwd = _viewRootOrReply(req, res, parsedUrl);
  if (!cwd) return;
  const targetDir = join(cwd, reqPath);
  // Address-bar / list-view / sort-driven listings all read sort+order here.
  // Defaults preserve the historical "directories first, name asc" behavior.
  const { sort, order } = normalizeSortParams(parsedUrl.searchParams);
  try {
    const entries = readdirSync(targetDir, { withFileTypes: true });
    const items = entries
      .filter(e => !deps.IGNORED_PATTERNS.has(e.name))
      .map(e => {
        // Dirent.isDirectory() does not dereference symlinks — a symlink pointing
        // at a directory also returns false. A symlink needs its own statSync
        // (following the link) to learn the real type, otherwise the client would
        // render a symlink-to-dir as a file and refuse to expand it. Broken links
        // fall back to 'file' so one bad entry cannot 404 the whole listing.
        // Files and directories take their size/mtimeMs from the same stat call,
        // avoiding a second syscall for symlinks.
        let type = e.isDirectory() ? 'directory' : 'file';
        let stat = null;
        if (e.isSymbolicLink()) {
          try {
            stat = statSync(join(targetDir, e.name));
            type = stat.isDirectory() ? 'directory' : 'file';
          }
          catch { type = 'file'; }
        } else {
          // Always stat so the list view and size/mtime sorts have data. A
          // single failing entry must not 404 the whole listing — degrade to
          // null metrics instead (broken symlink, EACCES race, etc.).
          try { stat = statSync(join(targetDir, e.name)); }
          catch (err) { if (err && err.code !== 'ENOENT') reportSwallowed('filesFs.entry.stat', err); }
        }
        return {
          name: e.name,
          type,
          size: stat && type === 'file' ? stat.size : null,
          mtimeMs: stat ? stat.mtimeMs : null,
        };
      })
      .sort(compareEntries(sort, order));
    // 使用 git check-ignore 批量检测被 .gitignore 忽略的文件
    let gitIgnoredSet = new Set();
    try {
      const names = items.map(i => {
        const rel = reqPath === '.' ? i.name : `${reqPath}/${i.name}`;
        return i.type === 'directory' ? `${rel}/` : rel;
      });
      if (names.length > 0) {
        const result = await deps.execWithStdin('git', ['check-ignore', '--stdin'], names.join('\n'), {
          cwd,
          timeout: 3000,
        });
        result.split('\n').filter(Boolean).forEach(line => {
          const name = line.endsWith('/') ? line.slice(0, -1) : line;
          const baseName = name.includes('/') ? name.split('/').pop() : name;
          gitIgnoredSet.add(baseName);
        });
      }
    } catch { /* git 未安装或非 git 仓库，忽略 */ }
    const result = items.map(i => gitIgnoredSet.has(i.name) ? { ...i, gitIgnored: true } : i);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
  } catch (err) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Directory not found' }));
  }
}

function renameFile(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', () => {
    let parsed;
    try { parsed = JSON.parse(body); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
      return;
    }
    try {
      const { oldPath, newName } = parsed;
      if (!oldPath || !newName) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing oldPath or newName' }));
        return;
      }
      // 安全校验
      if (oldPath.startsWith('/') || oldPath.includes('..') || newName.includes('/') || newName.includes('\\') || newName.includes('..')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid path' }));
        return;
      }
      const cwd = _viewRootOrReply(req, res, parsedUrl, parsed.project, parsed.instance);
      if (!cwd) return;
      const oldFullPath = join(cwd, oldPath);
      const parentDir = dirname(oldFullPath);
      const newFullPath = join(parentDir, newName);
      // 检查源文件存在
      if (!existsSync(oldFullPath)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'File not found' }));
        return;
      }
      if (!isPathContained(oldFullPath, cwd)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Path traversal not allowed' }));
        return;
      }
      // On a case-insensitive filesystem the differently-cased destination is
      // the source itself, not a collision. A temporary name makes the case
      // change work on NTFS and APFS even when realpath keeps the old casing.
      const oldName = basename(oldPath);
      if (oldName !== newName && oldName.toLowerCase() === newName.toLowerCase()) {
        try {
          if (realpathSync.native(newFullPath) === realpathSync.native(oldFullPath)) {
            const tempPath = join(parentDir, `.ccv-rename-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`);
            renameSyncWithRetry(oldFullPath, tempPath);
            try { renameSyncWithRetry(tempPath, newFullPath); }
            catch (err) {
              try { renameSyncWithRetry(tempPath, oldFullPath); }
              catch (rollbackErr) { reportSwallowed('filesFs.renameRollback', rollbackErr, { tempPath }); }
              throw err;
            }
            const newRelPath = oldPath.includes('/') ? oldPath.substring(0, oldPath.lastIndexOf('/') + 1) + newName : newName;
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, newPath: newRelPath }));
            return;
          }
        } catch (err) {
          // Case-sensitive filesystems have no destination to realpath yet;
          // that is the normal rename case, not a server error.
          if (err.code !== 'ENOENT') {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err.message }));
            return;
          }
        }
      }
      // 检查目标是否已存在
      if (existsSync(newFullPath)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Target already exists' }));
        return;
      }
      renameSyncWithRetry(oldFullPath, newFullPath);
      const newRelPath = oldPath.includes('/') ? oldPath.substring(0, oldPath.lastIndexOf('/') + 1) + newName : newName;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, newPath: newRelPath }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

function moveFile(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', () => {
    let parsed;
    try { parsed = JSON.parse(body); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
      return;
    }
    try {
      const { fromPath, toDir } = parsed;
      // toDir === '' 合法:移到项目根目录(侧边栏/弹窗的「拖到空白 = 移到根」依赖于此;
      // 此前用 !toDir 误判 400,该交互从未生效)。undefined/null/非字符串仍是缺失/非法。
      if (!fromPath || typeof toDir !== 'string') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing fromPath or toDir' }));
        return;
      }
      // 安全校验
      if (fromPath.startsWith('/') || fromPath.includes('..') || toDir.startsWith('/') || toDir.includes('..')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid path' }));
        return;
      }
      const cwd = _viewRootOrReply(req, res, parsedUrl, parsed.project, parsed.instance);
      if (!cwd) return;
      const oldFullPath = join(cwd, fromPath);
      const toDirFull = join(cwd, toDir);
      // 检查源文件/目录存在
      if (!existsSync(oldFullPath)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Source not found' }));
        return;
      }
      // 检查目标目录存在且是目录
      if (!existsSync(toDirFull) || !statSync(toDirFull).isDirectory()) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Target directory not found' }));
        return;
      }
      // 不能把目录移到自身或其子目录下
      if (statSync(oldFullPath).isDirectory()) {
        const srcResolved = resolve(oldFullPath);
        const destResolved = resolve(toDirFull);
        if (destResolved === srcResolved || destResolved.startsWith(srcResolved + sep)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Cannot move directory into itself' }));
          return;
        }
      }
      const name = basename(fromPath);
      if (!isPathContained(oldFullPath, cwd) || !isPathContained(toDirFull, cwd)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Path traversal not allowed' }));
        return;
      }
      const newFullPath = join(toDirFull, name);
      // 检查目标位置不存在同名文件
      if (existsSync(newFullPath)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Target already exists' }));
        return;
      }
      try {
        renameSync(oldFullPath, newFullPath);
      } catch (mvErr) {
        if (mvErr.code === 'EXDEV') {
          // 跨文件系统：fallback to copy + delete。先 lstat 拒 symlink ——避免攻击者 swap 让
          // cpSync 跟随复制 + rmSync 跟随删除（同 /api/delete-file 的 TOCTOU）。
          const oldStat = lstatSync(oldFullPath);
          if (oldStat.isSymbolicLink()) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Cannot move symbolic links via this endpoint' }));
            return;
          }
          if (oldStat.isDirectory()) {
            // dereference: false 是 Node 默认，但显式写明意图——避免未来默认变更让递归 copy
            // 跟随内嵌 symlink 复制到 newFullPath 形成 cwd 内"指向 cwd 外"的活链。
            cpSync(oldFullPath, newFullPath, { recursive: true, dereference: false });
            rmSync(oldFullPath, { recursive: true, force: true });
          } else {
            copyFileSync(oldFullPath, newFullPath);
            unlinkSync(oldFullPath);
          }
        } else if (mvErr.code === 'EEXIST') {
          res.writeHead(409, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Target already exists' }));
          return;
        } else {
          throw mvErr;
        }
      }
      // 返回前端 JSON 统一 POSIX 风格，path.join 在 Win 上会产 backslash，需 normalize 回 '/'。
      const newRelPath = join(toDir, name).replace(/\\/g, '/');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, newPath: newRelPath }));
    } catch (err) {
      console.error('move-file error:', err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  });
}

function deleteFile(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', () => {
    let parsed;
    try { parsed = JSON.parse(body); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
      return;
    }
    try {
      const { path: filePath } = parsed;
      if (!filePath) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing path' }));
        return;
      }
      if (filePath.startsWith('/') || filePath.includes('..')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid path' }));
        return;
      }
      const cwd = _viewRootOrReply(req, res, parsedUrl, parsed.project, parsed.instance);
      if (!cwd) return;
      const fullPath = join(cwd, filePath);
      if (!existsSync(fullPath)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'File not found' }));
        return;
      }
      const realFull = realpathSync(fullPath);
      const realCwd = realpathSync(cwd);
      if (!realFull.startsWith(realCwd + sep)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Path traversal not allowed' }));
        return;
      }
      // 用 lstatSync 不跟随 symlink ——避免 TOCTOU 攻击者把目标换成软链让 rmSync(recursive)
      // 在 POSIX 上跟着删 cwd 外的目录。一切 symlink 目标都拒绝。
      const stat = lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Cannot delete symbolic links via this endpoint' }));
        return;
      }
      if (stat.isDirectory()) {
        // protectedDirs 守卫得对 Win backslash 路径 & NTFS case-insensitive 同时设防 ——
        // 否则 `path: "node_modules\\foo"` 或 `".GIT"` 都能绕过 split('/') 直接删整目录。
        const protectedDirs = new Set(['node_modules', '.git', '.svn', '.hg']);
        const normalizedSegs = filePath.split(/[\\/]/).map(s => s.toLowerCase());
        if (normalizedSegs.some(part => protectedDirs.has(part))) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Cannot delete protected directory' }));
          return;
        }
        // Defense-in-depth：lstat 跟 rmSync 间窗内攻击者再次 swap → 再 realpath 确认。
        const realFull2 = realpathSync(fullPath);
        if (!realFull2.startsWith(realCwd + sep)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Path escaped cwd after validation' }));
          return;
        }
        rmSync(fullPath, { recursive: true, force: true });
      } else if (stat.isFile()) {
        unlinkSync(fullPath);
      } else {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Unsupported path type' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

function revealFile(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', () => {
    let parsed;
    try { parsed = JSON.parse(body); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
      return;
    }
    try {
      const { path: filePath } = parsed;
      if (!filePath) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing path' }));
        return;
      }
      if (filePath.startsWith('/') || filePath.includes('..')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid path' }));
        return;
      }
      const cwd = _viewRootOrReply(req, res, parsedUrl, parsed.project, parsed.instance);
      if (!cwd) return;
      const fullPath = join(cwd, filePath);
      if (!existsSync(fullPath)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'File not found' }));
        return;
      }
      const realFull = realpathSync(fullPath);
      const realCwd = realpathSync(cwd);
      if (!realFull.startsWith(realCwd + sep)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Path traversal not allowed' }));
        return;
      }
      const plat = process.platform;
      if (plat === 'darwin' || plat === 'win32') {
        revealInOs(fullPath);
      } else {
        // Linux: a directory reveals itself; a file reveals its parent (xdg-open on
        // a file would launch the default app). Shared helper, see lib/os-open.js.
        revealInOs(fullPath, { isDir: statSync(fullPath).isDirectory() });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, fullPath }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

function openFile(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', () => {
    let parsed;
    try { parsed = JSON.parse(body); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
      return;
    }
    try {
      const { path: filePath } = parsed;
      if (!filePath) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing path' }));
        return;
      }
      if (filePath.startsWith('/') || filePath.includes('..')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid path' }));
        return;
      }
      const cwd = _viewRootOrReply(req, res, parsedUrl, parsed.project, parsed.instance);
      if (!cwd) return;
      const fullPath = join(cwd, filePath);
      if (!existsSync(fullPath)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'File not found' }));
        return;
      }
      const realFull = realpathSync(fullPath);
      const realCwd = realpathSync(cwd);
      if (!realFull.startsWith(realCwd + sep)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Path traversal not allowed' }));
        return;
      }
      const plat = process.platform;
      if (plat === 'darwin') {
        execFile('open', [fullPath], () => {});
      } else if (plat === 'win32') {
        execFile('cmd.exe', ['/c', 'start', '', fullPath], { windowsHide: true }, () => {});
      } else {
        execFile('xdg-open', [fullPath], () => {});
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

function resolvePath(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', async () => {
    let parsed;
    try { parsed = JSON.parse(body); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
      return;
    }
    try {
      const cwd = _viewRootOrReply(req, res, parsedUrl, parsed.project, parsed.instance);
      if (!cwd) return;
      // Address-bar absolute path branch: { absolutePath } resolves a host
      // absolute path against the viewed root and returns the project-relative
      // relPath the browser navigates with. The existing { path } branch is
      // unchanged (pure string join; never stats, never rejects missing paths).
      if (typeof parsed.absolutePath === 'string') {
        // SECURITY: the absolute branch is a host-filesystem existence oracle
        // (it stats the path and distinguishes 404 / 400-outside / 403-EACCES).
        // Hold it to the same bar as /api/target-resolve-path — admin + a
        // same-origin browser request — because the global
        // Access-Control-Allow-Origin: * would otherwise let any web page
        // probe the loopback server for arbitrary host paths.
        if (!isAdminReq(req, isLocal) || !isSameOriginBrowserRequest(req, parsedUrl)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'forbidden' }));
          return;
        }
        const abs = parsed.absolutePath;
        if (abs.length === 0 || abs.length > 4096 || /[\x00-\x1f]/.test(abs) || !isAbsoluteHostPath(abs)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid path' }));
          return;
        }
        let real;
        // realpathSync.native returns the on-disk casing on case-insensitive
        // filesystems (macOS APFS / Windows NTFS); the JS implementation keeps
        // the input casing, which would make the containment check below
        // reject legitimate in-root paths spelled with different casing.
        try { real = realpathSync.native(abs); } catch (err) {
          const status = err && err.code === 'ENOENT' ? 404 : (err && err.code === 'EACCES' ? 403 : 400);
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: status === 404 ? 'Path not found' : 'Invalid path' }));
          return;
        }
        const realCwd = realpathSync.native(cwd);
        if (real !== realCwd && !real.startsWith(realCwd + sep)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Path traversal not allowed' }));
          return;
        }
        const st = statSync(real);
        const relPath = real === realCwd ? '' : real.slice(realCwd.length + 1).split(sep).join('/');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, fullPath: real, relPath, type: st.isDirectory() ? 'directory' : 'file' }));
        return;
      }
      const relPath = parsed.path || '';
      if (relPath.startsWith('/') || relPath.includes('..')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid path' }));
        return;
      }
      const fullPath = relPath ? join(cwd, relPath) : cwd;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, fullPath }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

// Host-absolute path probe for the address-bar branch above: POSIX (/foo) and
// Windows drive-letter (C:\foo / C:/foo) spellings. UNC (\\server\share) is
// refused — the browser has no business resolving network shares.
function isAbsoluteHostPath(p) {
  return p.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(p);
}

// Lightweight existence probe for the chat markdown code-span feature: the web
// client batches path-looking inline code spans here and only renders them
// clickable when the file provably exists. Uniform {exists:false} for every
// not-readable-as-regular-file outcome (missing / outside allowlist / denied /
// directory) — never echoes policy reasons, so this is a strictly weaker oracle
// than /api/file-content's 404/403 split.
const FILES_EXISTS_MAX_BATCH = 50;
const FILES_EXISTS_MAX_PATH = 1024;
const FILES_EXISTS_MAX_BODY = 256 * 1024; // 50 × 1024 + JSON overhead ≪ this

function filesExists(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  let aborted = false;
  req.on('data', chunk => {
    body += chunk;
    if (body.length > FILES_EXISTS_MAX_BODY && !aborted) {
      aborted = true;
      res.writeHead(413, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Request too large' }));
      req.destroy();
    }
  });
  req.on('end', () => {
    if (aborted) return;
    let parsed;
    try { parsed = JSON.parse(body); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
      return;
    }
    const paths = parsed && parsed.paths;
    if (!Array.isArray(paths)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid paths' }));
      return;
    }
    if (paths.length > FILES_EXISTS_MAX_BATCH) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Too many paths' }));
      return;
    }
    for (const p of paths) {
      if (typeof p !== 'string' || p.length > FILES_EXISTS_MAX_PATH) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid path' }));
        return;
      }
    }
    const cwd = _viewRootOrReply(req, res, parsedUrl, parsed.project, parsed.instance);
    if (!cwd) return;
    const results = paths.map(p => ({ path: p, exists: probeFileExists(p, cwd) }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ results }));
  });
}

function probeFileExists(p, cwd) {
  try {
    const isAbs = /^([a-zA-Z]:[\\/]|[\\/])/.test(p);
    // Mirrors /api/file-content: a relative `..` segment can never be opened by
    // the click path either, so report it as non-existent rather than 400.
    // Segment-wise check — a legit filename like `foo..bar.md` must not match.
    if (!isAbs && p.split(/[\\/]/).includes('..')) return false;
    // Resolve BEFORE isReadAllowed: realpathSync inside the policy resolves
    // relative input against process.cwd(), which is the app dir (not the
    // project) in packaged Electron runs.
    const absPath = isAbs ? p : resolve(cwd, p);
    const policy = isReadAllowed(absPath);
    if (!policy.ok) return false;
    return statSync(policy.real).isFile();
  } catch {
    return false; // one bad path must not sink the whole batch
  }
}

function createFile(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', () => {
    let parsed;
    try { parsed = JSON.parse(body); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
      return;
    }
    try {
      const { dirPath, name } = parsed;
      if (!name) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing name' }));
        return;
      }
      if (name.includes('/') || name.includes('\\') || name.includes('..') || /[\x00-\x1f]/.test(name)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid file name' }));
        return;
      }
      const relDir = dirPath || '';
      if (relDir.startsWith('/') || relDir.includes('..')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid path' }));
        return;
      }
      const cwd = _viewRootOrReply(req, res, parsedUrl, parsed.project, parsed.instance);
      if (!cwd) return;
      const fullDirPath = relDir ? join(cwd, relDir) : cwd;
      if (!existsSync(fullDirPath) || !statSync(fullDirPath).isDirectory()) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Directory not found' }));
        return;
      }
      const realDir = realpathSync(fullDirPath);
      const realCwd = realpathSync(cwd);
      if (realDir !== realCwd && !realDir.startsWith(realCwd + sep)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Path traversal not allowed' }));
        return;
      }
      const fullPath = join(fullDirPath, name);
      if (existsSync(fullPath)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'File already exists' }));
        return;
      }
      writeFileSync(fullPath, '');
      const relPath = relDir ? `${relDir}/${name}` : name;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, path: relPath }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

function openTerminal(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', () => {
    let parsed;
    try { parsed = JSON.parse(body); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
      return;
    }
    try {
      const relDir = (parsed.path || '');
      if (relDir.startsWith('/') || relDir.includes('..')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid path' }));
        return;
      }
      const cwd = _viewRootOrReply(req, res, parsedUrl, parsed.project, parsed.instance);
      if (!cwd) return;
      const fullDir = relDir ? join(cwd, relDir) : cwd;
      if (!existsSync(fullDir) || !statSync(fullDir).isDirectory()) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Directory not found' }));
        return;
      }
      const realDir = realpathSync(fullDir);
      const realCwd = realpathSync(cwd);
      if (realDir !== realCwd && !realDir.startsWith(realCwd + sep)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Path traversal not allowed' }));
        return;
      }
      openTerminalAt(fullDir);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

function createDir(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', () => {
    let parsed;
    try { parsed = JSON.parse(body); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
      return;
    }
    try {
      const { dirPath, name } = parsed;
      if (!name) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing name' }));
        return;
      }
      if (name.includes('/') || name.includes('\\') || name.includes('..') || /[\x00-\x1f]/.test(name)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid folder name' }));
        return;
      }
      const relDir = dirPath || '';
      if (relDir.startsWith('/') || relDir.includes('..')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid path' }));
        return;
      }
      const cwd = _viewRootOrReply(req, res, parsedUrl, parsed.project, parsed.instance);
      if (!cwd) return;
      const fullDirPath = relDir ? join(cwd, relDir) : cwd;
      if (!existsSync(fullDirPath) || !statSync(fullDirPath).isDirectory()) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Directory not found' }));
        return;
      }
      const realDir = realpathSync(fullDirPath);
      const realCwd = realpathSync(cwd);
      if (realDir !== realCwd && !realDir.startsWith(realCwd + sep)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Path traversal not allowed' }));
        return;
      }
      const fullPath = join(fullDirPath, name);
      if (existsSync(fullPath)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Already exists' }));
        return;
      }
      mkdirSync(fullPath);
      const relPath = relDir ? `${relDir}/${name}` : name;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, path: relPath }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

// "Extract here" for .zip archives. Extraction safety (zip-slip, symlink,
// zip-bomb, conflict abort) lives in lib/archive-extract.js; this handler only
// resolves the view root, validates the request path, and maps error codes.
// 5xx responses never forward err.message — it may contain absolute paths.
function extractArchive(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', async () => {
    let parsed;
    try { parsed = JSON.parse(body); } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
      return;
    }
    try {
      const relPath = parsed.path || '';
      if (typeof relPath !== 'string' || !relPath || relPath.startsWith('/') || relPath.includes('..')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid path' }));
        return;
      }
      if (!relPath.toLowerCase().endsWith('.zip')) {
        res.writeHead(415, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Only .zip archives are supported', code: 'NOT_ZIP' }));
        return;
      }
      const cwd = _viewRootOrReply(req, res, parsedUrl, parsed.project, parsed.instance);
      if (!cwd) return;
      const fullZipPath = join(cwd, relPath);
      if (!existsSync(fullZipPath) || !statSync(fullZipPath).isFile()) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Archive not found', code: 'NOT_FOUND' }));
        return;
      }
      const realZip = realpathSync(fullZipPath);
      if (!isPathContained(realZip, cwd)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Path traversal not allowed' }));
        return;
      }
      const result = await extractZipToDir(realZip, dirname(realZip));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, ...result }));
    } catch (err) {
      const status = err.status || 500;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        error: status >= 500 ? 'Extract failed' : err.message,
        code: err.code || 'EXTRACT_FAILED',
        ...(err.conflicts ? { conflicts: err.conflicts, totalConflicts: err.totalConflicts } : {}),
      }));
    }
  });
}

function openLogDir(req, res) {
  // Project dir works for both formats (legacy v1 files and the v2 sessions/
  // tree are siblings under it); LOG_DIR is the pre-workspace fallback.
  const dir = _logDir || LOG_DIR;
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  execFile(cmd, [dir], { windowsHide: true }, () => {});
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, dir }));
}

function openProfileDir(req, res) {
  const dir = dirname(PROFILE_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  execFile(cmd, [dir], { windowsHide: true }, () => {});
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, dir }));
}

function openProjectDir(req, res, parsedUrl) {
  const dir = _viewRootOrReply(req, res, parsedUrl);
  if (!dir) return;
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  execFile(cmd, [dir], { windowsHide: true }, () => {});
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, dir }));
}

function openMemoryDir(req, res) {
  // memory 目录推导与 files-content.js projectMemory(cwd→encoded→memory)保持一致；若一方改动需同步。
  // 仅打开目录、不读文件，故无需 projectMemory 内的 realpath/traversal 校验。
  const cwd = (process.env.CCV_PROJECT_DIR || process.cwd()).replace(/[/\\]+$/, '');
  const encoded = cwd.replace(/[^a-zA-Z0-9-]/g, '-');
  const dir = join(getClaudeConfigDir(), 'projects', encoded, 'memory');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  execFile(cmd, [dir], { windowsHide: true }, (err) => {
    if (err) console.error('[CC Viewer] openMemoryDir failed:', err.message);
  });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, dir }));
}

function editorOpen(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', () => {
    try {
      const { sessionId, filePath } = JSON.parse(body);
      if (!sessionId || !filePath) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing sessionId or filePath' }));
        return;
      }
      deps.editorSessions.set(sessionId, { filePath, done: false, createdAt: Date.now() });
      // Broadcast to all terminal WebSocket clients
      if (deps.terminalWss) {
        const msg = JSON.stringify({ type: 'editor-open', sessionId, filePath });
        deps.terminalWss.clients.forEach(client => {
          if (client.readyState === 1) {
            try { client.send(msg); } catch {}
          }
        });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
    }
  });
}

function editorStatus(req, res, parsedUrl, isLocal, deps) {
  const id = parsedUrl.searchParams.get('id');
  if (!id) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Missing id' }));
    return;
  }
  const session = deps.editorSessions.get(id);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ done: session ? session.done : true }));
}

function editorDone(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', () => {
    try {
      const { sessionId } = JSON.parse(body);
      if (!sessionId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing sessionId' }));
        return;
      }
      const session = deps.editorSessions.get(sessionId);
      if (session) {
        session.done = true;
      }
      // Clean up after a short delay to allow the polling to pick it up
      setTimeout(() => deps.editorSessions.delete(sessionId), 5000);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid request body' }));
    }
  });
}

export const filesFsRoutes = [
  { method: 'POST', match: 'exact', path: '/api/upload', handler: upload },
  { method: 'POST', match: 'prefix', path: '/api/import-file', handler: importFile },
  { method: 'GET', match: 'prefix', path: '/api/browse-dir', handler: browseDir },
  { method: 'GET', match: 'exact', path: '/api/files', handler: files },
  { method: 'POST', match: 'exact', path: '/api/rename-file', handler: renameFile },
  { method: 'POST', match: 'exact', path: '/api/move-file', handler: moveFile },
  { method: 'POST', match: 'exact', path: '/api/delete-file', handler: deleteFile },
  { method: 'POST', match: 'exact', path: '/api/reveal-file', handler: revealFile },
  { method: 'POST', match: 'exact', path: '/api/open-file', handler: openFile },
  { method: 'POST', match: 'exact', path: '/api/resolve-path', handler: resolvePath },
  { method: 'POST', match: 'exact', path: '/api/files-exists', handler: filesExists },
  { method: 'POST', match: 'exact', path: '/api/create-file', handler: createFile },
  { method: 'POST', match: 'exact', path: '/api/open-terminal', handler: openTerminal },
  { method: 'POST', match: 'exact', path: '/api/create-dir', handler: createDir },
  { method: 'POST', match: 'exact', path: '/api/extract-archive', handler: extractArchive },
  { method: 'POST', match: 'exact', path: '/api/open-log-dir', handler: openLogDir },
  { method: 'POST', match: 'exact', path: '/api/open-profile-dir', handler: openProfileDir },
  { method: 'POST', match: 'exact', path: '/api/open-project-dir', handler: openProjectDir },
  { method: 'POST', match: 'exact', path: '/api/open-memory-dir', handler: openMemoryDir },
  { method: 'POST', match: 'exact', path: '/api/editor-open', handler: editorOpen },
  { method: 'GET', match: 'prefix', path: '/api/editor-status', handler: editorStatus },
  { method: 'POST', match: 'exact', path: '/api/editor-done', handler: editorDone },
];
