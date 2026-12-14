// Shared execution layer for the context-menu keys built in fileContextMenu.js.
// Both the sidebar (FileExplorer.jsx) and the remote file browser modal
// (FileBrowserModal.jsx) create their menu handlers through this factory, so
// behavior stays identical on both surfaces.
//
// renameMode: 'inline' — sidebar tree; renaming happens in the row label (the
//                        surface keeps its own submitRename; the factory only
//                        calls startEditing).
//             'modal'  — FileBrowserModal rows/cells; rename via Modal.confirm
//                        + Input (the modal has no inline-edit infrastructure).
import React from 'react';
import { Modal, Input, message } from 'antd';
import { t } from '../../i18n';
import { apiUrl, withViewParams, withTargetParams } from '../../utils/apiUrl';
import { copyTextToClipboard } from '../../utils/terminalClipboard';
import { launchWorkspace, isTransportError, isSameDirectory } from '../../utils/workspaceLaunch';
import { reportSwallowed } from '../../utils/errorReport';
import { extractArchiveErrorKey } from '../../utils/archiveExtractError';

// Same Modal.confirm input styling used by the sidebar's new-file/new-dir flows.
const nameInputStyle = {
  background: 'var(--bg-container)',
  borderColor: 'var(--border-primary)',
  color: 'var(--text-secondary)',
  caretColor: 'var(--text-secondary)',
};

// Submit the confirm dialog when Enter is pressed inside the name input.
function confirmOnEnter() {
  document.querySelector('.ant-modal-confirm-btns .ant-btn-primary')?.click();
}

// Re-entrancy guard for the newWorkspace launch chain (one launch at a time per
// page; the server deliberately does not dedupe — every accepted request is one
// new session, so a double click must not double-spawn).
let _newWorkspaceInFlight = false;

// Same re-entrancy guard for extractArchive (one extraction at a time per page).
let _extractInFlight = false;

export function createFileMenuHandler({
  path,            // childPath (node scope) or currentPath (container scope; '' = root)
  name,            // item.name (node scope) or '' (container scope)
  isDir,
  renameMode,      // 'inline' | 'modal' (node scope only)
  startEditing,    // inline rename entry point (node scope, renameMode 'inline')
  onFileRenamed,   // (oldPath|null, newPath|null) post-mutation notification
  onAttachToChat,
  onInsertPathToChat,
  onDownload,      // optional; the modal passes its downloadFile helper
  onLaunchWorkspace, // optional ({projectName, path, instanceKey}) — "New Workspace (Session)"
                     // launch notification; the item renders only when this is
                     // wired (allowNewWorkspace in fileContextMenu.js).
  project,
  instance,
  target,          // optional; when set, the modal is browsing a CLAUDE.md/skill
                   // target — paths are navigation-root-relative and the
                   // /api/target-* write routes resolve the root server-side.
}) {
  // Target mode hits the /api/target-<op> routes (which resolve the navigation
  // root from the target identity); project mode hits the project-scoped routes.
  // The path is still sent in the body; the target identity rides the query.
  const endpoint = (name) => (target ? `/api/target-${name}` : `/api/${name}`);
  const viewUrl = (p) => withViewParams(withTargetParams(p, target), { project, instance });
  return ({ key }) => {
    switch (key) {
      case 'reveal':
        // Project root container uses the OS call without a path (open-project-dir
        // takes no body and never 400s on ''); any real path uses reveal-file. In
        // target mode always use the target reveal route ('' = navigation root).
        fetch(apiUrl(viewUrl(target ? endpoint('reveal-file') : (path ? '/api/reveal-file' : '/api/open-project-dir'))), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          ...(target || path ? { body: JSON.stringify({ path }) } : {}),
        }).catch(() => {});
        break;
      case 'openTerminal':
        fetch(apiUrl(viewUrl(endpoint('open-terminal'))), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path }),
        }).catch(() => {});
        break;
      case 'copyPath':
        fetch(apiUrl(viewUrl(endpoint('resolve-path'))), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path }),
        })
          .then(r => r.json())
          .then(data => {
            if (data.fullPath) {
              // copyTextToClipboard falls back to a hidden textarea +
              // execCommand('copy') on non-secure origins (LAN HTTP) where
              // navigator.clipboard is undefined — the remote case this menu
              // primarily serves. Success toast only on actual success.
              copyTextToClipboard(data.fullPath)
                .then(ok => { if (ok) message.success(t('ui.copied')); })
                .catch(() => {});
            }
          })
          .catch(() => {});
        break;
      case 'attachToChat':
        // Chat-only item; not offered in target mode (the modal wires no callback),
        // so the path here is always project-relative.
        onAttachToChat?.(path);
        break;
      case 'insertPathToChat':
        onInsertPathToChat?.(path);
        break;
      case 'download': {
        if (onDownload) { onDownload(path, name); break; }
        // Browser-native download via an attachment endpoint. apiUrl carries
        // base path + ?token=.
        const a = document.createElement('a');
        a.href = apiUrl(viewUrl(`/api/download-file?path=${encodeURIComponent(path)}`));
        a.download = name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        break;
      }
      case 'rename': {
        if (renameMode === 'inline') { startEditing?.(); break; }
        const inputId = `ccv-rename-${Date.now()}`;
        Modal.confirm({
          title: t('ui.contextMenu.rename'),
          content: (
            <Input id={inputId} autoFocus defaultValue={name} style={nameInputStyle} onPressEnter={confirmOnEnter} />
          ),
          okText: t('ui.contextMenu.rename'),
          // Failure throws → antd Modal.confirm keeps the dialog open for retry
          // (same pattern as newFile/newDir).
          onOk: async () => {
            const input = document.getElementById(inputId);
            const newName = (input?.value || '').trim();
            if (!newName || newName === name) return;
            let errMsg;
            try {
              const r = await fetch(apiUrl(viewUrl(endpoint('rename-file'))), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ oldPath: path, newName }),
              });
              const d = await r.json();
              if (r.ok) { if (onFileRenamed) onFileRenamed(path, d.newPath); return; }
              errMsg = d?.error || `HTTP ${r.status}`;
            } catch (err) {
              errMsg = err?.message || 'network error';
            }
            message.error(t('ui.renameFailed', { error: errMsg }));
            throw new Error(errMsg);
          },
        });
        break;
      }
      case 'newFile': {
        const inputId = `ccv-newfile-${Date.now()}`;
        Modal.confirm({
          title: t('ui.contextMenu.newFile'),
          content: (
            <Input id={inputId} autoFocus placeholder={t('ui.contextMenu.newFilePlaceholder')} style={nameInputStyle} onPressEnter={confirmOnEnter} />
          ),
          okText: t('ui.contextMenu.newFile'),
          onOk: async () => {
            const input = document.getElementById(inputId);
            const newName = (input?.value || '').trim();
            if (!newName) throw new Error('Empty filename');
            let errMsg;
            try {
              const r = await fetch(apiUrl(viewUrl(endpoint('create-file'))), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ dirPath: path, name: newName }),
              });
              // Use the server's returned path (like rename uses d.newPath):
              // client-side reconstruction diverges if the server normalizes.
              const d = await r.json();
              if (r.ok) { if (onFileRenamed) onFileRenamed(null, d.path); return; }
              errMsg = d?.error || `HTTP ${r.status}`;
            } catch (err) {
              errMsg = err?.message || 'network error';
            }
            message.error(t('ui.contextMenu.createFileFailed', { error: errMsg }));
            throw new Error(errMsg);
          },
        });
        break;
      }
      case 'newDir': {
        const inputId = `ccv-newdir-${Date.now()}`;
        Modal.confirm({
          title: t('ui.contextMenu.newDir'),
          content: (
            <Input id={inputId} autoFocus placeholder={t('ui.contextMenu.newDirPlaceholder')} style={nameInputStyle} onPressEnter={confirmOnEnter} />
          ),
          okText: t('ui.contextMenu.newDir'),
          onOk: async () => {
            const input = document.getElementById(inputId);
            const newName = (input?.value || '').trim();
            if (!newName) throw new Error('Empty dir name');
            let errMsg;
            try {
              const r = await fetch(apiUrl(viewUrl(endpoint('create-dir'))), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ dirPath: path, name: newName }),
              });
              // Use the server's returned path (like rename uses d.newPath):
              // client-side reconstruction diverges if the server normalizes.
              const d = await r.json();
              if (r.ok) { if (onFileRenamed) onFileRenamed(null, d.path); return; }
              errMsg = d?.error || `HTTP ${r.status}`;
            } catch (err) {
              errMsg = err?.message || 'network error';
            }
            message.error(t('ui.contextMenu.createDirFailed', { error: errMsg }));
            throw new Error(errMsg);
          },
        });
        break;
      }
      case 'newWorkspace': {
        // Built only where the caller wires the callback (sidebar explorer + the
        // project file-browser modal); never offered in target mode.
        if (!onLaunchWorkspace || target) break;
        // Re-entrancy guard: a double click must not spawn two launches (the server
        // deliberately does not dedupe — every accepted request is one new session).
        if (_newWorkspaceInFlight) break;
        _newWorkspaceInFlight = true;
        // A hung server must not wedge the guard forever (a permanently disabled
        // menu item is worse than a duplicate launch).
        const guardTimer = setTimeout(() => { _newWorkspaceInFlight = false; }, 30000);
        const hide = message.loading(t('ui.contextMenu.newWorkspaceLaunching'), 0);
        return Promise.all([
          // Absolute host path, resolved against the VIEWED project root (same
          // view-scoped call as copyPath).
          fetch(apiUrl(viewUrl(endpoint('resolve-path'))), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path }),
          }).then(r => r.json()),
          // Prior-log probe for the -c heuristic (WorkspaceList logCount parity).
          // Failure only loses auto-continue; it never blocks the launch.
          fetch(apiUrl('/api/workspaces'))
            .then(r => {
              // A rejected probe is fine (fail-open to fresh session); a non-OK
              // status is a degraded server — report it per the swallow rule.
              if (!r.ok) {
                reportSwallowed('fileMenu.newWorkspace.probe', new Error(`HTTP ${r.status}`));
                return null;
              }
              return r.json();
            })
            .catch((err) => { reportSwallowed('fileMenu.newWorkspace.probe', err); return null; }),
          // Bound project root of THIS server/tab (per-tab CCV_PROJECT_DIR in
          // Electron). Best-effort: a failed probe keeps the legacy semantics.
          fetch(apiUrl('/api/project-dir'))
            .then(r => {
              if (!r.ok) {
                reportSwallowed('fileMenu.newWorkspace.projectDir', new Error(`HTTP ${r.status}`));
                return null;
              }
              return r.json();
            })
            .catch((err) => { reportSwallowed('fileMenu.newWorkspace.projectDir', err); return null; }),
        ])
          .then(async ([resolved, list, projectDirRes]) => {
            if (!resolved?.fullPath) throw new Error(resolved?.error || 'resolve failed');
            const fullPath = resolved.fullPath;
            // Right-click on the CURRENT project root → a fresh session instance
            // (no -c), even when the folder has logs. Any other folder keeps the
            // picker semantics (reuse-or-spawn, -c iff logs exist).
            const forceNew = isSameDirectory(fullPath, projectDirRes?.dir);
            const known = list?.workspaces?.find(w => w.path === fullPath);
            const result = await launchWorkspace(fullPath, { logCount: forceNew ? 0 : (known?.logCount || 0), forceNew });
            if (!result.openedElsewhere) {
              onLaunchWorkspace({ projectName: result.projectName, path: fullPath, instanceKey: result.instanceKey || null });
            }
          })
          .catch(err => {
            // Transport-level failures (offline, non-JSON body) carry raw
            // browser/technical text — substitute the stable localized fallback,
            // same as WorkspaceList's launch error handling.
            const detail = isTransportError(err) ? t('ui.workspaces.launchFailed') : err.message;
            message.error(t('ui.contextMenu.newWorkspaceFailed', { error: detail }));
          })
          .finally(() => { clearTimeout(guardTimer); _newWorkspaceInFlight = false; hide(); });
      }
      case 'delete':
        Modal.confirm({
          title: isDir ? t('ui.contextMenu.deleteDirConfirm', { name }) : t('ui.contextMenu.deleteConfirm', { name }),
          okType: 'danger',
          okText: t('ui.contextMenu.delete'),
          onOk: async () => {
            let errMsg;
            try {
              const r = await fetch(apiUrl(viewUrl(endpoint('delete-file'))), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ path }),
              });
              if (r.ok) { if (onFileRenamed) onFileRenamed(path, null); return; }
              errMsg = `HTTP ${r.status}`;
              try { const d = await r.json(); if (d?.error) errMsg = d.error; } catch {}
            } catch (err) {
              errMsg = err?.message || 'network error';
            }
            message.error(t('ui.contextMenu.deleteFailed', { error: errMsg }));
            throw new Error(errMsg);
          },
        });
        break;
      case 'extractArchive': {
        // Defense in depth: the builder already hides this item in target mode,
        // but guard here too so a future call site can't POST the project route
        // with a target-relative path.
        if (target) break;
        // One extraction at a time per page: a double click must not fire a
        // second request that fails on the first one's output (same re-entrancy
        // concern as newWorkspace above).
        if (_extractInFlight) break;
        _extractInFlight = true;
        // Server extracts the zip next to itself and refuses to overwrite:
        // any conflict aborts with 409 + conflicts[] (zip-relative paths).
        const hide = message.loading(t('ui.contextMenu.extracting'), 0);
        fetch(apiUrl(viewUrl('/api/extract-archive')), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path }),
        })
          .then(async r => {
            const d = await r.json().catch((parseErr) => { reportSwallowed('fileMenu.extractArchive.json', parseErr); return {}; });
            if (r.ok && d.ok) {
              message.success(t('ui.contextMenu.extractDone', { count: d.files }));
              // (null, null): refresh the listing only — must not remap or close
              // the ArchivePreview the user may currently have open on this zip.
              onFileRenamed?.(null, null);
              return;
            }
            throw Object.assign(new Error(d.error || `HTTP ${r.status}`), { code: d.code, conflicts: d.conflicts, totalConflicts: d.totalConflicts, httpStatus: r.status });
          })
          .catch(err => {
            // Expected, user-explainable failures (conflict, encrypted, too
            // large, invalid zip) are already surfaced via a localized toast —
            // don't also log them. Only report genuinely unexpected ones
            // (transport failure, non-JSON body, 5xx, unknown code).
            const expected = err.conflicts?.length || (err.code && extractArchiveErrorKey(err.code));
            if (!expected) reportSwallowed('fileMenu.extractArchive', err);
            if (err.conflicts?.length) {
              message.error(t('ui.contextMenu.extractConflict', { name: err.conflicts[0], count: err.totalConflicts || err.conflicts.length }));
              return;
            }
            const key = extractArchiveErrorKey(err.code);
            message.error(key ? t(key) : t('ui.contextMenu.extractFailed', { error: err.message }));
          })
          .finally(() => { _extractInFlight = false; hide(); });
        break;
      }
    }
  };
}
