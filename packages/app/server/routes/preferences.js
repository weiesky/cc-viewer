// Preferences, Claude settings, and proxy-profile routes (moved verbatim from server.js).
import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, unlinkSync, statSync, realpathSync } from 'node:fs';
import { join, dirname, parse } from 'node:path';
import { homedir } from 'node:os';
import { LOG_DIR, setLogDir, getClaudeConfigDir, discoverClaudeExecutables, resolveExplicitClaudePath, CLAUDE_EXECUTABLE_PREF_KEY } from '../../findcc.js';
import { PROFILE_PATH, _defaultConfig, getActiveProfileId, getStoredRoles, isOfficialDefaultEndpoint, setActiveProfileForWorkspace, _loadProxyProfile, getGlobalDefaultProfileId, hydrateProfilesWithApiKeys, RETRY_CONFIG_PATH, _retryConfigState, _loadRetryConfigState, writeSessionPickFor } from '../interceptor.js';
import { migrateProxyProfileList, isValidRoleValue, PROXY_ROLE_KEYS } from '../lib/interceptor-core.js';
import { getSessionProxy, setSessionProxyProfile, pruneSessionProxyProfiles } from '../lib/proxy-session-registry.js';
import { filterClientsByInstance } from '../lib/v2/view-router.js';
import { DEFAULT_RETRY_CONFIG, validateRetryConfig, resolveRetryConfig } from '../lib/proxy/proxy-retry.js';
import { discoverCcSwitchProviders, mergeImportedProfiles } from '../lib/ccswitch-import.js';
import { reportSwallowed } from '../lib/error-report.js';
import { setLang } from '../i18n.js';
import { reconcileVoicePackPrefs as vpReconcile } from '../lib/voice-pack-manager.js';
import { readClaudeProjectModel } from '../lib/context-watcher.js';
import { inspectShellHook } from '../lib/shell-hook-inspect.js';
import { sendEventToClients } from '../lib/log-watcher.js';
import { listPlatforms } from '../lib/im/im-config.js';
import { runsFilePath } from '../lib/scheduled-task-runs-store.js';
import { mutatePrefs, applyPrefsPatch, readPrefsRaw } from '../lib/prefs-store.js';
import { mutateJsonSync } from '../lib/json-store.js';
import { persistProfilesApiKeys } from '../lib/credential-access.js';
import { isAdminReq } from '../lib/is-admin.js';
import { isSameOriginBrowserRequest } from '../lib/same-origin.js';
import { resolveWorkspacesBase, validateWorkspacesBaseCandidate, WORKSPACES_ROOT_PREF_KEY, _resetWorkspacesBaseMemo } from '../lib/workspace-create.js';
import {
  getCurrentProjectKey, getCurrentProjectName, hasFork, listForks, resolveScoped,
} from '../lib/project-prefs.js';

// IM bridge configs (dingtalk, feishu, …) carry base64 app secrets and are only exposed via the
// admin-only /api/dingtalk/* and /api/im/* surfaces (with secrets masked). Strip every platform's
// key from any /api/preferences read/write so an authorized LAN client can never see or set them.
function stripImConfigs(obj) {
  if (obj) for (const id of listPlatforms()) delete obj[id];
}

// Echo the workspace base onto a prefs response, or strip it. Single-source for the GET and
// POST echo (they must stay in lockstep — a host path must not leak on one path but not the
// other). Admin+same-origin sees workspacesRootEffective (the currently-effective base);
// everyone else gets neither key. createDefault:false so the read never mkdir's the default
// base on disk.
function _echoWorkspacesRoot(prefs, req, parsedUrl, isLocal) {
  if (isAdminReq(req, isLocal) && isSameOriginBrowserRequest(req, parsedUrl)) {
    const wb = resolveWorkspacesBase({ createDefault: false });
    prefs.workspacesRootEffective = wb.ok ? wb.base : null;
  } else {
    delete prefs[WORKSPACES_ROOT_PREF_KEY];
    delete prefs.workspacesRootEffective;
  }
}

// /theme 选择器特征：选项文案高特异、不太可能出现在普通生成输出里（ESC 兜底的门控签名）
const THEME_PICKER_RE = /Auto \(match terminal\)|colorblind-friendly/;

// 并发切主题防重入：双端同时 POST themeColor 时只允许一条 /theme 同步链路在途，
// 防止双监听器 + 双 /theme 注入 + 双 ESC（后到的 POST 仅落盘偏好，跳过 PTY 同步）。
let _themeSyncInFlight = false;
export function _resetThemeSyncForTests() { _themeSyncInFlight = false; }

function preferencesGet(req, res, parsedUrl, isLocal, deps) {
  let prefs = {};
  try { if (existsSync(deps.getPrefsFile())) prefs = JSON.parse(readFileSync(deps.getPrefsFile(), 'utf-8')); } catch { }
  // isAdmin = loopback OR authenticated remote (container/cloud admin); _isLocal stays the
  // physical loopback fact. Computed once up-front so every admin gate below (fork keys,
  // executable key, _isAdmin echo) uses the SAME value.
  const isAdmin = isAdminReq(req, isLocal);
  // auth 配置(含明文密码)与偏好同存于 preferences.json,但绝不能从这里下发 ——
  // 密码仅由 admin-only 的 /api/auth/state 暴露给本机。否则远程密码登录用户也能读到明文。
  // 全局 auth 与每个项目的 authByProject 覆盖都要剥离(后者同样含明文密码)。
  delete prefs.auth;
  delete prefs.authByProject;
  // 定时任务(含 prompt/调度状态)属敏感数据:只能经 /api/scheduled-tasks 读写(admin+same-origin),
  // 绝不随 prefs 下发/回写 —— 否则任何已授权客户端都能拿到 prompt 或借 applyPrefsPatch 注入任务。
  delete prefs.scheduledTasks;
  if (!isAdmin || !isSameOriginBrowserRequest(req, parsedUrl)) {
    delete prefs[CLAUDE_EXECUTABLE_PREF_KEY];
  }
  stripImConfigs(prefs); // dingtalk / feishu / … — admin-only, never to a LAN client
  // 项目独立配置（多人共用一台 server 时按项目隔离偏好）：非本机(LAN)客户端若当前项目有 fork，
  // 解析出该项目的有效偏好；本机(admin)始终看全局。forks blob 绝不下发，仅以 _projectPrefsKeys
  // 元信息告知本机管理入口该不该出现。元字段以 _ 前缀标记，POST 侧会剥离不落盘。
  const _projectKey = getCurrentProjectKey();
  // _scoped keys on isLocal (physical loopback): a remote admin still gets the scoped project
  // view like other remote users — only the MANAGE capability (_projectPrefsKeys) is admin-gated.
  const _scoped = !isLocal && hasFork(prefs, _projectKey);
  const _forkKeys = isAdmin ? listForks(prefs) : null; // 计算需早于 delete prefsByProject; admin（本机或远程）可见 fork 列表
  const _fork = _scoped ? prefs.prefsByProject[_projectKey] : null;
  delete prefs.prefsByProject;
  if (_scoped) {
    prefs = resolveScoped(prefs, _fork);
    // 防御性二次剥离：fork 按构造已不含密码/IM（写入侧已剥），但这是唯一把 fork 内容下发给远程
    // 客户端的读路径，与 admin 列表口保持对称——手改 preferences.json 注入的脏 fork 也不会泄露。
    delete prefs.auth;
    delete prefs.authByProject;
    delete prefs.scheduledTasks; // fork 防御性二次剥离:脏 fork 也不得把任务带给远程客户端
    stripImConfigs(prefs);
  }
  prefs.logDir = LOG_DIR; // 始终返回当前运行时的日志目录
  // Surface the workspace base (Global Settings "Workspace launch directory") so the UI
  // shows the configured override and the currently-effective value. Machine-global like
  // claudeExecutable/logDir, so it is admin-gated the same way (see the helper).
  // workspacesRootEffective resolves env > pref > default; null when the effective base
  // is invalid (e.g. a stored override whose path was later deleted) — the UI renders it
  // as "not set / invalid" rather than silently pointing at the default.
  _echoWorkspacesRoot(prefs, req, parsedUrl, isLocal);
  // 日志设置出厂默认"继承"：键缺失（从未设置过）才注入；显式关闭持久化的是 null（键存在），不覆盖。
  // 虚拟默认 —— 仅注入回包不落盘（GET 不写文件），直接读 preferences.json 的代码看不到该默认。
  // home-friendly 展示形态：设了 CLAUDE_CONFIG_DIR 的用户看到真实路径，默认用户看到 "~/.claude"
  // join() 而非字符串拼接，避免 Windows 分隔符不匹配导致比较失败
  const _cDir = getClaudeConfigDir();
  prefs.claudeConfigDir = _cDir === join(homedir(), '.claude') ? '~/.claude' : _cDir;
  // voice-pack id reconcile — strip references to audio files that no longer exist
  // so the client never tries to play a 404. Read-only here; client save path also runs this.
  if (prefs.approvalModal?.voicePack) {
    prefs.approvalModal.voicePack = vpReconcile(LOG_DIR, prefs.approvalModal.voicePack);
  }
  // 项目独立配置元信息（_ 前缀 = 仅回包、不落盘；POST 侧统一剥离）：前端据此决定
  // 非本机显示"启动项目独立配置"开关、admin（本机或已鉴权远程）在有 fork 时显示"配置管理"入口。
  // _isAdmin = loopback OR authenticated remote (container/cloud admin); _isLocal stays the
  // physical loopback fact (drives remote-only affordances like "Download to local").
  prefs._isLocal = isLocal;
  prefs._isAdmin = isAdmin;
  prefs._projectName = getCurrentProjectName();
  prefs._projectScoped = _scoped;
  if (isAdmin) prefs._projectPrefsKeys = _forkKeys;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(prefs));
}

function preferencesPost(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', async () => {
    // 解析与持久化分两段 try：JSON 坏 → 400 'Invalid JSON'；写盘/取锁失败 → 500/503（不再被误报成
    // 400 让客户端以为是请求体问题、也不重试瞬时锁超时）。
    let incoming;
    try { incoming = JSON.parse(body); }
    catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON' }));
      return;
    }
    try {
      // auth 只能经 admin-only 的 /api/auth/config 修改;剥掉 incoming.auth 与 incoming.authByProject
      // 防止任意已授权客户端(含远程密码登录用户)借 /api/preferences 改开关/密码、或植入/篡改
      // 任意项目的覆盖,绕过 admin 门禁。
      delete incoming.auth;
      delete incoming.authByProject;
      // Claude executable selection controls which local program CCV executes.
      // It is machine-global and therefore writable only by an admin (loopback, or an
      // authenticated remote admin) — never by an unauthenticated remote/project client.
      if (!isAdminReq(req, isLocal)) {
        delete incoming[CLAUDE_EXECUTABLE_PREF_KEY];
      } else if (Object.prototype.hasOwnProperty.call(incoming, CLAUDE_EXECUTABLE_PREF_KEY)) {
        const value = incoming[CLAUDE_EXECUTABLE_PREF_KEY];
        if (!isSameOriginBrowserRequest(req, parsedUrl)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Same-origin request required' }));
          return;
        }
        if (typeof value === 'string' && value.trim()) {
          const resolved = resolveExplicitClaudePath(value.trim().slice(0, 4096));
          if (!resolved) {
            res.writeHead(422, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Claude executable path is not launchable' }));
            return;
          }
          incoming[CLAUDE_EXECUTABLE_PREF_KEY] = resolved.path;
        } else {
          incoming[CLAUDE_EXECUTABLE_PREF_KEY] = null;
        }
      }
      // Workspace base override (Global Settings "Workspace launch directory"). It controls
      // where POST /api/workspaces/create creates folders on the host — machine-global like
      // logDir/claudeExecutable, so a non-admin may never set it (strip), and it must pass
      // the same sensitive/root/ownership validation as the CCV_WORKSPACES_ROOT env override
      // (routes/workspace-create.js). A non-string/clearing value removes the override (revert
      // to the env var or the default ~/cc-viewer-workspaces). CCV_WORKSPACES_ROOT, when set,
      // always wins over this pref (resolveWorkspacesBase precedence env > pref > default).
      let changedWorkspacesRoot = false;
      if (!isAdminReq(req, isLocal)) {
        delete incoming[WORKSPACES_ROOT_PREF_KEY];
      } else if (Object.prototype.hasOwnProperty.call(incoming, WORKSPACES_ROOT_PREF_KEY)) {
        const value = incoming[WORKSPACES_ROOT_PREF_KEY];
        if (!isSameOriginBrowserRequest(req, parsedUrl)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Same-origin request required' }));
          return;
        }
        if (typeof value === 'string' && value.trim()) {
          // Validate against the SAME rules the create route enforces (must be an existing
          // absolute dir, not a fs root / sensitive overlap / non-owned writable) — without
          // auto-creating or memoizing. Reject ~ and relative spellings outright.
          const trimmed = value.trim().slice(0, 4096);
          if (trimmed.startsWith('~') || !parse(trimmed).root) {
            res.writeHead(422, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'workspacesRoot must be an absolute path' }));
            return;
          }
          if (!existsSync(trimmed) || !statSync(trimmed).isDirectory()) {
            res.writeHead(422, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'workspacesRoot does not exist or is not a directory' }));
            return;
          }
          const real = realpathSync(trimmed);
          const valid = validateWorkspacesBaseCandidate(real);
          if (!valid.ok) {
            res.writeHead(422, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'workspacesRoot is not a valid workspace base', detail: valid.error }));
            return;
          }
          incoming[WORKSPACES_ROOT_PREF_KEY] = real;
          changedWorkspacesRoot = true;
        } else {
          incoming[WORKSPACES_ROOT_PREF_KEY] = null;
          changedWorkspacesRoot = true;
        }
      }
      // prefsByProject(项目独立配置 fork)只能经 admin-only 的 /api/project-prefs/* 修改；元字段
      // (_isLocal/_projectScoped/…)仅 GET 回包，绝不让它们经 /api/preferences 落盘污染。
      delete incoming.prefsByProject;
      // Scheduled tasks are writable only via /api/scheduled-tasks (admin+same-origin) — no client
      // (admin included) may inject/clear/overwrite tasks through a prefs POST (claim CAS and schedule
      // state validation live only in the store layer).
      delete incoming.scheduledTasks;
      // contextCompaction is a rule list; a non-array value would be persisted verbatim and the web
      // normalizer would silently collapse it to the built-in default rule. Drop malformed values,
      // mirroring the fork-side cleanPatch guard (routes/project-prefs.js).
      if (Object.prototype.hasOwnProperty.call(incoming, 'contextCompaction') && !Array.isArray(incoming.contextCompaction)) {
        delete incoming.contextCompaction;
      }
      for (const k of Object.keys(incoming)) if (k[0] === '_') delete incoming[k];
      // IM bridge configs 同理：只能经 admin-only 的 /api/dingtalk/config、/api/im/* 修改，禁止借
      // /api/preferences 植入凭据。
      stripImConfigs(incoming);
      // 切日志目录：把旧文件的完整内容（含 auth 密码 / prefsByProject forks / 其它偏好）带到新位置，
      // 避免切目录后密码与各项目 fork 凭空消失；并把写目标在 setLogDir 前后固定为"新文件"，让本次
      // 合并只跑在一个文件 / 一把锁上（不再因 LOG_DIR 中途漂移而劈裂进程内锁队列）。
      // logDir 是机器全局、可改变进程数据根的操作（移动 vault 根会影响 LAN 门与代理注入），
      // 因此只允许 admin（本机 loopback 或已鉴权远程 admin）触发——未鉴权远程/项目客户端直接剥掉。
      let targetFile = deps.getPrefsFile();
      let carried = null;
      let oldLogDir = null;
      if (incoming.logDir && typeof incoming.logDir === 'string') {
        if (!isAdminReq(req, isLocal)) {
          delete incoming.logDir; // non-admin cannot move the data root (would open the LAN gate)
        } else {
          carried = readPrefsRaw(targetFile); // 旧文件全量（锁外读，迁移属罕见 admin 操作）
          oldLogDir = LOG_DIR;
          setLogDir(incoming.logDir);
          targetFile = deps.getPrefsFile();
        }
      }
      // 全局写入：locked + atomic（prefs-store），与 fork 写共用同一把锁，避免并发写互相覆盖含密码的
      // preferences.json。Deep-merge approvalModal 的逻辑下沉到 applyPrefsPatch，与 /api/project-prefs
      // 的 fork 写共用一份合并实现，防止两路漂移。
      const prefs = await mutatePrefs((p) => {
        // 迁移：把旧文件里新文件尚无的键（auth/forks/其它偏好）带过来，再应用本次补丁
        if (carried) for (const k of Object.keys(carried)) if (!(k in p)) p[k] = carried[k];
        applyPrefsPatch(p, incoming, { logDir: LOG_DIR });
      }, targetFile);
      // The workspace base is memoized at first use (resolveWorkspacesBase). A successful
      // override write must invalidate it or the NEXT /api/workspaces/create keeps creating
      // under the OLD base until restart.
      if (changedWorkspacesRoot) _resetWorkspacesBaseMemo();
      // UI 切语言时同步服务端 i18n currentLang，让 DingTalk 桥接等服务端 t() 立即跟随。
      // setLang 自带 locale 校验，非法值回落 en。
      if (incoming.lang) setLang(incoming.lang);
      // 主题切换时同步到 Claude Code CLI：发 /theme，监听输出验证结果。
      // 现代 CLI（≥2.x）的 /theme 是交互式选择器（args 被忽略），注入后对话框可能
      // 残留在终端：
      //   - mismatch 时**不再重发** /theme —— toggle 语义已不存在，重发只会把选择器
      //     再次打开，把终端困进"确认-重开"循环（Windows ConPTY 下每轮全屏重绘洪泛）。
      //   - 5s 超时若 buf 检出选择器特征（选项文案，见 THEME_PICKER_RE），补发一次
      //     ESC 关闭残留对话框。无特征绝不发 ESC —— CLI 正在流式生成时 /theme 只是被
      //     排队、对话框未开，误发 ESC 会 interrupt 用户正在跑的任务（宁漏关不误发）。
      if (incoming.themeColor && deps.writeToPty && deps.onPtyData && !_themeSyncInFlight) {
        _themeSyncInFlight = true;
        const target = incoming.themeColor === 'light' ? 'light' : 'dark';
        let buf = '';
        const removeListener = deps.onPtyData((data) => {
          buf += data;
          if (buf.length > 4096) buf = buf.slice(-2048); // 限制 buf 大小
          // 解析 PTY 输出中的 "Theme set to light" 或 "Theme set to dark"
          const match = buf.match(/Theme set to (light|dark)/);
          if (match) {
            removeListener();
            clearTimeout(timeout);
            _themeSyncInFlight = false;
            if (match[1] !== target) {
              console.warn(`[preferences] CLI theme sync mismatch: got ${match[1]}, wanted ${target} (no retry; modern /theme is an interactive picker)`);
            }
          }
        });
        // 5 秒超时，避免监听器泄漏；检出选择器残留时 ESC 兜底关闭
        const timeout = setTimeout(() => {
          removeListener();
          _themeSyncInFlight = false;
          if (THEME_PICKER_RE.test(buf)) {
            try { deps.writeToPty('\x1b'); } catch {}
          }
        }, 5000);
        try { deps.writeToPty('/theme\r'); } catch {}
      }
      // 回显里也剥离 auth/authByProject(含 base64 密码) —— GET 已剥离,POST 回显同样不能漏给
      // 已授权的远程客户端。磁盘上的值已在上面写入,这里只清内存对象供响应用。
      delete prefs.auth;
      delete prefs.authByProject;
      delete prefs.prefsByProject; // fork blob 绝不回显（与 GET 一致）
      delete prefs.scheduledTasks; // 任务(含 prompt)同样不回显——读写都走 /api/scheduled-tasks
      if (!isAdminReq(req, isLocal) || !isSameOriginBrowserRequest(req, parsedUrl)) {
        delete prefs[CLAUDE_EXECUTABLE_PREF_KEY];
      }
      // Same admin gate for the workspace base: echo the effective value to admins, and
      // strip the stored override + effective path from non-admin / non-same-origin
      // callers (a host filesystem path must not leak to a LAN client) — mirrors the GET.
      _echoWorkspacesRoot(prefs, req, parsedUrl, isLocal);
      stripImConfigs(prefs);
      // logDir 切换时把旧根的定时任务运行历史一并搬到新根(任务定义已随 carried 进新 prefs;
      // 历史不带过去会让既有任务的运行记录凭空消失)。best-effort:失败仅留痕,不影响主流程。
      if (oldLogDir && oldLogDir !== LOG_DIR) {
        try {
          const oldRuns = runsFilePath(oldLogDir);
          const newRuns = runsFilePath(LOG_DIR);
          if (existsSync(oldRuns) && !existsSync(newRuns)) {
            copyFileSync(oldRuns, newRuns);
            try { unlinkSync(oldRuns); } catch { /* best-effort */ }
          }
        } catch (err) { reportSwallowed('preferences.logdir-runs-move', err); }
      }
      prefs.logDir = LOG_DIR;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(prefs));
    } catch (err) {
      // 写盘/取锁失败：锁超时 → 503（瞬时，客户端可重试）；其余持久化错误 → 500。绝不再用 400。
      const isLockTimeout = /Lock acquisition timeout/.test(err?.message || '');
      res.writeHead(isLockTimeout ? 503 : 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Failed to save preferences' }));
    }
  });
}

function claudeExecutablesGet(req, res, parsedUrl, isLocal, deps) {
  const isAdmin = isAdminReq(req, isLocal);
  if (!isAdmin || !isSameOriginBrowserRequest(req, parsedUrl)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: isAdmin ? 'Same-origin request required' : 'Loopback only' }));
    return;
  }
  let configuredPath = null;
  try {
    const prefs = readPrefsRaw(deps.getPrefsFile());
    const value = prefs?.[CLAUDE_EXECUTABLE_PREF_KEY];
    if (typeof value === 'string' && value.trim()) configuredPath = value.trim();
  } catch { }
  const candidates = discoverClaudeExecutables({ configuredPath }).map(({
    path, source, version, isNpmVersion,
  }) => ({ path, source, version, isNpmVersion }));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    configuredPath,
    effectivePath: process.env.CCV_CLAUDE_EXECUTABLE || null,
    candidates,
  }));
}

function claudeSettingsGet(req, res, parsedUrl, isLocal, deps) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  const fileEnv = deps.claudeSettings.env || {};
  // 与 Claude Code 保持一致：settings.json env 优先，fallback 到 process.env
  const env = { ...fileEnv };
  if (!env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS && process.env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS) {
    env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS = process.env.CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS;
  }
  // claudeProjectModel：从 ~/.claude.json projects[cwd].lastModelUsage 推断，
  // 给前端血条 calibration 'auto' 模式作启动期回落（避免 haiku init ping 让血条
  // 错显 200K，详见 src/utils/helpers.js resolveCalibrationTokens）。
  const projectCwd = process.env.CCV_PROJECT_DIR || process.cwd();
  const claudeSettings = deps.claudeSettings;
  // L1: shell hook 状态(只读;不传模板构造器 → stale 恒 false,stale 精确判定由 cli.js
  // 侧 refreshShellHookState 负责,这里回答「装没装」足够面板提示用)。失败退化 null。
  let shellHook = null;
  try { shellHook = inspectShellHook(null); } catch (err) { reportSwallowed('prefs.shellHook', err); }
  res.end(JSON.stringify({ env, model: claudeSettings.model || null, showThinkingSummaries: claudeSettings.showThinkingSummaries || false, claudeAvailable: process.env.CCV_CLAUDE_MISSING !== '1', claudeProjectModel: readClaudeProjectModel(projectCwd), shellHook }));
}

function claudeSettingsPost(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', () => {
    try {
      const incoming = JSON.parse(body);
      const settingsPath = join(getClaudeConfigDir(), 'settings.json');
      let settings = {};
      try { if (existsSync(settingsPath)) settings = JSON.parse(readFileSync(settingsPath, 'utf-8')); } catch { }
      Object.assign(settings, incoming);
      writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
      Object.assign(deps.claudeSettings, incoming);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON' }));
    }
  });
}

// ── Per-session proxy binding helpers (GET /api/proxy-profiles?instanceKey=) ──────
// A binding counts as "session-scoped" only when its main is still resolvable: 'max'
// (explicit Default) or a profile id present in the served list. A dangling binding
// (profile deleted out from under it) falls back to the global view instead of
// surfacing an id the UI can't render.
function sessionScopedBindingPresent(binding, data) {
  if (!binding || typeof binding.main !== 'string' || !binding.main) return false;
  if (binding.main === 'max') return true;
  const list = data && Array.isArray(data.profiles) ? data.profiles : [];
  return list.some((p) => p && p.id === binding.main);
}
function sessionBindingActive(binding) { return binding.main; }
function sessionBindingRoles(binding) {
  return { subagent: binding.roles?.subagent || 'follow', teammate: binding.roles?.teammate || 'follow' };
}

// Persist a session-scope proxy choice for the OWNING workspace's FUTURE sessions. Writes
// the workspace's session-pick.json — a slot consumed ONLY by the seed provider — and NOT
// the workspace default active-profile.json: that file's watcher + _reconcileSeedBindings
// re-align seed-origin session bindings, which would silently hot-swap every sibling seed
// session in the same workspace. The pick slot only determines how the next launch / a
// fresh session seeds that workspace. The live in-memory binding stays the source of truth
// for the running session; this NEVER touches profile.json.active (global-scope semantics).
// Best-effort and fully non-throwing: the in-memory binding is already in effect, so any
// failure here must not surface as a request error (which would read as "failed but actually
// applied"); the boolean result is echoed to the client as `persisted` so that distinction
// is observable.
async function _persistSessionPick(sessionKey, { activeId, roles } = {}) {
  try {
    // IM workers project IM_<id>/active-profile.json from the platform config on every boot —
    // writing a pick here would create a second source of truth that the next boot overwrites. Skip.
    if (process.env.CCV_IM_PLATFORM) return false;
    const hasActive = typeof activeId === 'string' && activeId;
    const hasRoles = roles && typeof roles === 'object' && Object.keys(roles).length > 0;
    if (!hasActive && !hasRoles) return false; // empty patch: don't bump the file mtime
    // Resolve the owning workspace: prefer the registry tag (fast path, set at seed and
    // carried forward across user writes); fall back to a sdk-manager lookup by instanceKey.
    let projectKey = getSessionProxy(sessionKey)?.workspace;
    if (!projectKey) {
      try {
        const sdk = await import('../lib/sdk-manager.js');
        projectKey = sdk.getSessionProjectKey(sessionKey);
      } catch (err) { reportSwallowed('proxy-profiles.session-ws-resolve', err); }
    }
    if (!projectKey) return false; // PTY mode / closed or foreign session: nothing to persist to
    return writeSessionPickFor(projectKey, hasActive ? activeId : undefined, hasRoles ? roles : undefined);
  } catch (err) {
    reportSwallowed('proxy-profiles.session-pick-persist', err);
    return false;
  }
}

function proxyProfilesGet(req, res, parsedUrl, isLocal, deps) {
  try {
    let data = existsSync(PROFILE_PATH) ? JSON.parse(readFileSync(PROFILE_PATH, 'utf-8')) : deps.defaultProxyProfiles;
    // 旧配置一次性迁移（models/activeModel → ANTHROPIC_MODEL）；有变更则回写磁盘并刷新 active profile。
    if (Array.isArray(data.profiles)) {
      const { profiles: migrated, changed } = migrateProxyProfileList(data.profiles);
      if (changed) {
        try {
          // Write the migration back while pulling apiKeys into the vault (so the old plaintext is
          // never re-persisted). Read-merge-write INSIDE the lock (mutateJsonSync mutates in place
          // and the kernel writes back the same reference), mutexed with the startup credential-strip
          // and proxyProfilesPost.
          mutateJsonSync(PROFILE_PATH, (current) => {
            const base = (current && typeof current === 'object' && !Array.isArray(current)) ? current : {};
            const stripped = persistProfilesApiKeys(migrated, null, { isMaskedFn: () => false });
            base.profiles = stripped;
            return base;
          }, { mode: 0o600, strictCorrupt: true, fallback: {} });
          data = { ...data, profiles: migrated };
          _loadProxyProfile();
        } catch { /* 迁移落盘失败不阻塞 GET；下次仍会尝试 */ }
      }
    }
    // profile.json no longer carries apiKeys (they live in the credential vault) — decrypt-backfill
    // them onto the list for serving. The local admin gets plaintext to view/copy; a remote caller
    // is masked by deps.maskProfiles below (same as before).
    if (Array.isArray(data.profiles)) {
      data = { ...data, profiles: hydrateProfilesWithApiKeys(data.profiles) };
    }
    // 用 interceptor.getActiveProfileId() 返回 effective active（workspace > profile.json.active > 'max'）
    // Per-session override: ?instanceKey= with an existing binding resolves that session's
    // OWN main/roles (and marks sessionScoped) instead of the process-global value.
    const globalActive = getGlobalDefaultProfileId();
    const reqInstance = (() => {
      const v = parsedUrl && parsedUrl.searchParams && typeof parsedUrl.searchParams.get === 'function'
        ? parsedUrl.searchParams.get('instanceKey') : null;
      return (typeof v === 'string' && /^ccv-[0-9a-f]+$/.test(v)) ? v : null;
    })();
    const sessionBinding = reqInstance ? getSessionProxy(reqInstance) : undefined;
    const sessionScoped = sessionScopedBindingPresent(sessionBinding, data);
    const effectiveActive = sessionScoped ? sessionBindingActive(sessionBinding) : getActiveProfileId();
    const effectiveRoles = sessionScoped ? sessionBindingRoles(sessionBinding) : getStoredRoles();
    // 本机(127.0.0.1)= admin：下发明文 profile.apiKey 供本人在编辑表单(👁 折叠)里查阅/复制；已授权
    // 的远程客户端只拿脱敏值(****+后4位)。保存时若回传脱敏值，POST 侧 isMasked() 会保留磁盘原值。
    // 镜像 /api/auth/state 的密码、/api/dingtalk/status 的 appSecret 策略。
    // roles 返回**存储值**（不做休眠调整）：休眠只是请求侧不生效，若返回有效值，UI 缓存后
    // 在下次无关 POST 回写会把休眠中的分配清掉。officialDefault 驱动 UI 隐藏角色分配区。
    const full = { ...data, active: effectiveActive, roles: effectiveRoles, officialDefault: isOfficialDefaultEndpoint(), globalActive, sessionScoped, ...(reqInstance ? { instanceKey: reqInstance } : {}) };
    const payload = isLocal ? full : deps.maskProfiles(full);
    // defaultConfig.apiKey 始终脱敏：它在列表里是常显文本(无 👁 折叠)，且 Max/OAuth 默认配置的 key
    // 可能是 OAuth token；只有可编辑 profile 的 key 才按 isLocal 明文下发。
    if (_defaultConfig) payload.defaultConfig = { ..._defaultConfig, apiKey: _defaultConfig.apiKey ? deps.maskApiKey(_defaultConfig.apiKey) : null };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  } catch {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(deps.defaultProxyProfiles));
  }
}

function proxyProfilesPost(req, res, parsedUrl, isLocal, deps) {
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', async () => {
    try {
      const incoming = JSON.parse(body);
      if (!incoming || typeof incoming !== 'object' || !Array.isArray(incoming.profiles)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid profile data: profiles must be an array' }));
        return;
      }
      // active/roles scope: 'session' (write the per-instanceKey binding; never write
      // profile.json.active, and mirror the choice into the owning workspace's session-pick
      // slot — NOT the workspace default active-profile.json — so the next launch seeds that
      // workspace from the last pick without reconciling live sibling sessions) / 'global'
      // (global default + workspace) / absent (legacy client = unchanged, workspace + global
      // fallback).
      // 在读/校验阶段只确定 scope 与 instanceKey；active/roles 的具体校验在 sanitizedRoles
      // 之后、落盘之前（见下），以便 roles-only 会话调用也有合法判定依据。
      const scope = incoming.scope === 'session' || incoming.scope === 'global' ? incoming.scope : null;
      const hasActive = typeof incoming.active === 'string' && incoming.active;
      let sessionKey = (typeof incoming.instanceKey === 'string' && /^ccv-[0-9a-f]+$/.test(incoming.instanceKey)) ? incoming.instanceKey : null;
      // 确保 max profile 始终存在
      if (!incoming.profiles.some(p => p.id === 'max')) {
        incoming.profiles = [{ id: 'max', name: 'Default' }, ...(incoming.profiles || [])];
      }
      // 角色分配校验：只认 subagent/teammate 两个 key（roles.main 之类的杂键直接丢弃）；
      // 值必须是 follow / max / 入参 profiles 里存在的 id（按将落盘的列表校验，而非旧文件），
      // 非法值归 'follow'（宽容风格，不 400）。被删 profile 的悬空角色由读取时归 follow 兜底。
      let sanitizedRoles;
      if (incoming.roles && typeof incoming.roles === 'object' && !Array.isArray(incoming.roles)) {
        const byId = new Map(incoming.profiles.map(p => [p.id, p]));
        sanitizedRoles = {};
        for (const k of PROXY_ROLE_KEYS) {
          if (!(k in incoming.roles)) continue; // 未提交的 key 不进 patch → 合并时保留存储值
          const v = incoming.roles[k];
          // key 提交了但值非法（非字符串 / 悬空 id）→ 归 'follow'（显式纠正，不是保留）
          sanitizedRoles[k] = (typeof v === 'string' && v && isValidRoleValue(v, byId)) ? v : 'follow';
        }
      }
      // session 作用域的兜底寻址 + 校验。必须在落盘之前完成——被拒（400）的请求不得改写
      // profile.json / vault。
      if (scope === 'session' && !sessionKey) {
        // Fallback: an older/again-loading frontend may legitimately lack the key on the
        // bound view. Resolve the bound session's primary instance server-side (dynamic
        // import — never eagerly load the Agent SDK in PTY mode) instead of silently
        // degrading to a global write that wouldn't reach the (already-seeded) session.
        try {
          const boundCwd = process.env.CCV_PROJECT_DIR || process.cwd();
          const sdk = await import('../lib/sdk-manager.js');
          const resolved = sdk.resolveBoundPrimaryInstanceKey(boundCwd);
          if (typeof resolved === 'string' && /^ccv-[0-9a-f]+$/.test(resolved)) sessionKey = resolved;
        } catch (err) { reportSwallowed('proxy-profiles.resolve-session-key', err); }
      }
      if (scope === 'session') {
        const byId = new Map(incoming.profiles.map(p => [p.id, p]));
        // main 角色不接受 'follow'（main 无 follow 目标）：以前它只留在内存无害，现在会被
        // 持久化为 session-pick 的 activeId='follow'，重启后 seed 拿到一个无法匹配的 id。
        // main 只允许 'max' 或列表内真实 profile id（角色 subagent/teammate 的 follow 仍合法）。
        const activeOk = !hasActive || (incoming.active !== 'follow' && isValidRoleValue(incoming.active, byId));
        if (!sessionKey || !activeOk || (!hasActive && !sanitizedRoles)) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid instanceKey/profile for session scope' }));
          return;
        }
      }
      // Only the profiles list is written to profile.json; `active` is no longer persisted here
      // (avoids cross-process clobbering). The existing file's `active` field is preserved so an
      // older ccv or a hand editor can still fall back to it. Read-merge-write INSIDE the lock
      // (mutateJsonSync), mutexed with the startup credential-strip and setActiveProfileForWorkspace —
      // an unlocked snapshot would let persistProfilesApiKeys' deletion loop remove concurrently-added
      // vault entries and overwrite the whole list.
      // apiKey 抽出到凭证 vault（密文存 credentials.json），profile.json 不再携带 key。
      // masked 回显 → 保留该 profile 的既有 vault 条目（不动、不回写 sentinel）；
      // 新明文 → 写 vault；空 → 删该条目；被移除的 profile（全量替换端点）→ 删其 vault 条目。
      mutateJsonSync(PROFILE_PATH, (current) => {
        const existing = (current && typeof current === 'object' && !Array.isArray(current)) ? current : {};
        const strippedProfiles = persistProfilesApiKeys(incoming.profiles, existing.profiles, { isMaskedFn: deps.isMasked });
        existing.profiles = strippedProfiles;
        return existing;
      }, { mode: 0o600, strictCorrupt: true, fallback: {} });
      // active/roles 走 workspace 级别存储（当前进程独占）；合并语义：缺省字段保留文件现值
      // Whether the session choice was also mirrored to the owning workspace's session-pick
      // slot (echoed to the client only for session scope; false = applied in memory only).
      let sessionPickPersisted = false;
      if (scope === 'session') {
        // 会话级：写进程内映射（主代理 + 角色）——活会话的唯一事实源，不碰全局默认。
        // roles 按 key 合并：未提交的角色保留会话现值（与 workspace mergeActivePayload 同语义）。
        const existing = getSessionProxy(sessionKey);
        setSessionProxyProfile(sessionKey, {
          main: hasActive ? incoming.active : (existing?.main || getGlobalDefaultProfileId()),
          roles: {
            subagent: sanitizedRoles && 'subagent' in sanitizedRoles ? sanitizedRoles.subagent : (existing?.roles?.subagent || 'follow'),
            teammate: sanitizedRoles && 'teammate' in sanitizedRoles ? sanitizedRoles.teammate : (existing?.roles?.teammate || 'follow'),
          },
        });
        // Mirror the choice into the owning workspace's session-pick slot (NEVER the workspace
        // default active-profile.json — that would reconcile live seed siblings via its
        // watcher). Best-effort and never rejects (the in-memory binding already applies).
        // Submitting the validated subset (not the merged binding roles) keeps the per-key
        // merge from overwriting the other role's stored pick.
        sessionPickPersisted = await _persistSessionPick(sessionKey, { activeId: hasActive ? incoming.active : undefined, roles: sanitizedRoles });
        _loadProxyProfile(); // 列表可能同时变了
      } else if (hasActive || sanitizedRoles) {
        setActiveProfileForWorkspace(hasActive ? incoming.active : undefined, sanitizedRoles);
      } else {
        _loadProxyProfile(); // 仅列表变化时也刷新一次以反映删除 / 重命名
      }
      // 清理悬空会话映射：只针对"本次确实从列表中消失"的 profile id（而非整张提交列表），
      // 避免陈旧 tab 的全量列表把别的会话仍有效的绑定清掉。与 scope 无关。
      if (pruneSessionProxyProfiles) {
        // incoming.profiles 已是落盘后的全量；任何不在这张表里的绑定 id 都是悬空。
        // 注意：这是删 profile 的唯一入口，故以新列表为准清理是安全的。
        pruneSessionProxyProfiles(new Set(incoming.profiles.map(p => p.id)));
      }
      // SSE：session 变更只发同实例客户端（别戳到其他会话的 tab）；global/列表刷新全发。
      // session 作用域下生效的 active 是该会话映射里的 main（roles-only 调用时回退到现值）。
      const sessionNow = scope === 'session' ? getSessionProxy(sessionKey) : null;
      const effectiveActive = scope === 'session' ? (sessionNow?.main || null) : getActiveProfileId();
      const activeProfile = incoming.profiles?.find(p => p.id === effectiveActive) || null;
      const maskedProfile = activeProfile?.apiKey ? { ...activeProfile, apiKey: deps.maskApiKey(activeProfile.apiKey) } : activeProfile;
      const globalActive = getGlobalDefaultProfileId();
      if (scope === 'session') {
        const targets = filterClientsByInstance(deps.clients, sessionKey);
        sendEventToClients(targets, 'proxy_profile', { active: effectiveActive, profile: maskedProfile, instanceKey: sessionKey, roles: sessionNow ? sessionBindingRoles(sessionNow) : undefined, globalActive });
      } else {
        sendEventToClients(deps.clients, 'proxy_profile', { active: effectiveActive, profile: maskedProfile, roles: getStoredRoles(), global: true, globalActive });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        scope: scope || 'global',
        active: effectiveActive,
        globalActive,
        // Session scope only: whether the choice was also mirrored to the workspace's
        // session-pick slot (false = applied to the live session in memory only).
        ...(scope === 'session' ? { persisted: sessionPickPersisted } : {}),
      }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON' }));
    }
  });
}

// ── 代理重试配置（GET/POST + SSE，仿 proxyProfilesGet/Post，但无密钥脱敏、无 workspace 隔离）──
// 返回 { config, defaults }：config = 当前生效（env 基础 + retry-config.json 覆盖后的 live binding）；
// defaults = DEFAULT_RETRY_CONFIG，供 UI「恢复默认」按钮参照。

function retryConfigGet(req, res, _parsedUrl, _isLocal, _deps) {
  try {
    // _retryConfigState 是 live binding（watchFile 刷新），即当前生效配置。
    // 缺省兜底：若拦截器尚未初始化（理论上不会，但防御性），即时解析一次。
    const config = _retryConfigState || resolveRetryConfig();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ config, defaults: DEFAULT_RETRY_CONFIG }));
  } catch {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ config: DEFAULT_RETRY_CONFIG, defaults: DEFAULT_RETRY_CONFIG }));
  }
}

function retryConfigPost(req, res, _parsedUrl, isLocal, deps) {
  // Admin-only, mirroring ccswitchImportPost: retry config is written to a
  // cross-process file every ccv instance hot-reloads, and race/stagger with
  // high concurrency multiplies the HOST's paid upstream requests — an unauthenticated
  // LAN client must not be able to amplify the host's API spend machine-wide.
  // An authenticated remote admin (container/cloud) is trusted like the loopback admin.
  if (!isAdminReq(req, isLocal)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'retry config is local-only' }));
    return;
  }
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', () => {
    try {
      const incoming = JSON.parse(body);
      if (!incoming || typeof incoming !== 'object' || !incoming.config || typeof incoming.config !== 'object') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid retry config: expected { config: {...} }' }));
        return;
      }
      // 校验 + 归一化（与 resolveRetryConfig 共用 validateRetryConfig，单一真源）
      const validated = validateRetryConfig(incoming.config);
      // 合并默认值，保证写盘的是完整配置（缺字段回落默认，避免读到半截配置）
      const toWrite = { ...DEFAULT_RETRY_CONFIG, ...validated };
      const dir = dirname(RETRY_CONFIG_PATH);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      writeFileSync(RETRY_CONFIG_PATH, JSON.stringify(toWrite, null, 2), { mode: 0o600 });
      // 立即刷新本进程 live binding（不等 watchFile 1.5s 轮询）
      _loadRetryConfigState();
      // SSE 广播给本进程所有客户端（同 proxy_profile 模式）
      sendEventToClients(deps.clients, 'retry_config', { config: _retryConfigState });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid JSON' }));
    }
  });
}

// ── cc-switch 导入 ─────────────────────────────────────
// cc-switch 是 Tauri 桌面应用，把供应商凭证存 SQLite（cc-switch.db providers 表）。
// 本路由跨平台探测 cc-switch 数据目录，只读查 claude 类型供应商，映射成 cc-viewer profile。
// GET=预览（不落盘）；POST=执行导入（merge 进 profile.json + SSE 广播刷新）。

async function ccswitchProvidersGet(req, res, _parsedUrl, isLocal, _deps) {
  try {
    const result = await discoverCcSwitchProviders();
    // 脱敏：非本机不下发明文 apiKey（与 proxyProfilesGet 的 maskProfiles 策略一致）
    const profiles = isLocal ? result.profiles : (result.profiles || []).map(p => ({
      ...p,
      apiKey: p.apiKey ? `${p.apiKey.slice(0, 4)}****` : '',
    }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      profiles,
      currentId: result.currentId || null,
      dbPath: result.dbPath,
      error: result.error,
    }));
  } catch (err) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ profiles: [], error: String(err && err.message || err) }));
  }
}

// POST body 可选 { setActive: true } —— 是否把 cc-switch 的 current 设为 cc-viewer active。
// 默认不设（避免覆盖用户当前选择）。导入只 merge 列表，凭证刷新幂等。
async function ccswitchImportPost(req, res, _parsedUrl, isLocal, deps) {
  if (!isAdminReq(req, isLocal)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'cc-switch import is local-only' }));
    return;
  }
  let body = '';
  req.on('data', chunk => { body += chunk; if (body.length > deps.MAX_POST_BODY) req.destroy(); });
  req.on('end', async () => {
    try {
      const incoming = body ? JSON.parse(body) : {};
      const setActive = incoming && incoming.setActive === true;
      const result = await discoverCcSwitchProviders();
      if (result.error && result.profiles.length === 0) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: result.error, imported: 0, updated: 0 }));
        return;
      }
      // Read existing profile.json. A missing file is a legitimate first import,
      // but a file that exists and fails to parse must ABORT: merging into an
      // empty base and writing back would silently wipe every user-created
      // proxy_ profile (existing IS the source of truth here, unlike
      // proxyProfilesPost where the client sends the full desired list).
      let existing = { profiles: [] };
      if (existsSync(PROFILE_PATH)) {
        let parsed = null;
        try {
          parsed = JSON.parse(readFileSync(PROFILE_PATH, 'utf-8'));
        } catch (err) {
          reportSwallowed('ccswitch-import.read-existing', err);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            ok: false,
            error: 'existing profile.json is unreadable; import aborted to avoid overwriting your profiles',
            imported: 0, updated: 0,
          }));
          return;
        }
        // JSON that parses to a non-object (null, array, number) is just as
        // destructive to merge into — treat it the same as a parse failure.
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            ok: false,
            error: 'existing profile.json has an unexpected shape; import aborted to avoid overwriting your profiles',
            imported: 0, updated: 0,
          }));
          return;
        }
        existing = parsed;
      }
      // Persist: locked read-merge-write (mutateJsonSync), mutexed with the other profile.json
      // writers. The merge MUST be recomputed inside the lock against the CURRENT on-disk list —
      // computing it outside from a pre-lock snapshot and overwriting the whole list would erase a
      // proxy-profiles POST that lands in that window. apiKeys are pulled into the vault; merge
      // semantics never delete existing vault entries (no existingProfiles passed). cc-switch imports
      // fresh plaintext keys (not a masked echo), so isMaskedFn is always false. `merged` is read
      // back out of the lock for the response counts.
      let merged = null;
      mutateJsonSync(PROFILE_PATH, (current) => {
        const base = (current && typeof current === 'object' && !Array.isArray(current)) ? current : {};
        merged = mergeImportedProfiles(base.profiles || [], result.profiles);
        base.profiles = persistProfilesApiKeys(merged.profiles, null, { isMaskedFn: () => false });
        return base;
      }, { mode: 0o600, strictCorrupt: true, fallback: {} });
      // active 处理：setActive=true 且 cc-switch 有 current → 切换；否则保持现状
      let activeChanged = false;
      if (setActive && result.currentId) {
        setActiveProfileForWorkspace(result.currentId);
        activeChanged = true;
      } else {
        _loadProxyProfile(); // 刷新列表（可能增删了）
      }
      // SSE 广播给前端刷新（profile: 'refresh' 是 truthy 哨兵，
      // 触发 AppBase SSE handler 的 if(data.profile) 重新 GET 全量列表）
      const effectiveActive = getActiveProfileId();
      sendEventToClients(deps.clients, 'proxy_profile', {
        active: effectiveActive,
        profile: 'refresh',
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        imported: merged.imported,
        updated: merged.updated,
        total: merged.profiles.length,
        activeChanged,
        dbPath: result.dbPath,
      }));
    } catch (err) {
      // ok:false keeps the response contract uniform — the client decides
      // success strictly on data.ok, never on the presence of counter fields.
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: String(err && err.message || err) }));
    }
  });
}

export const preferencesRoutes = [
  { method: 'GET', match: 'exact', path: '/api/preferences', handler: preferencesGet },
  { method: 'POST', match: 'exact', path: '/api/preferences', handler: preferencesPost },
  { method: 'GET', match: 'exact', path: '/api/claude-executables', handler: claudeExecutablesGet },
  { method: 'GET', match: 'exact', path: '/api/claude-settings', handler: claudeSettingsGet },
  { method: 'POST', match: 'exact', path: '/api/claude-settings', handler: claudeSettingsPost },
  { method: 'GET', match: 'exact', path: '/api/proxy-profiles', handler: proxyProfilesGet },
  { method: 'POST', match: 'exact', path: '/api/proxy-profiles', handler: proxyProfilesPost },
  { method: 'GET', match: 'exact', path: '/api/retry-config', handler: retryConfigGet },
  { method: 'POST', match: 'exact', path: '/api/retry-config', handler: retryConfigPost },
  { method: 'GET', match: 'exact', path: '/api/ccswitch-providers', handler: ccswitchProvidersGet },
  { method: 'POST', match: 'exact', path: '/api/ccswitch-import', handler: ccswitchImportPost },
];
