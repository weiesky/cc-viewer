import React, { useState, useCallback, useRef, useEffect, useMemo, useContext } from 'react';
import { Dropdown, Button } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { t } from '../../i18n';
import { apiUrl, withViewParams } from '../../utils/apiUrl';
import { getFileIcon } from '../../utils/fileIcons';
import { getPreviewKind } from '../../utils/previewKind.js';
import { SettingsContext } from '../../contexts/SettingsContext';
import OpenFolderIcon from '../common/OpenFolderIcon';
import HtmlPreviewModal from '../common/HtmlPreviewModal';
import FileBrowserModal from './FileBrowserModal';
import { buildFileContextMenuItems } from './fileContextMenu';
import { createFileMenuHandler } from './fileContextMenuActions';
import { importFiles, isExternalFileDrag, getTopLevelEntries } from './importFiles';
import { moveFile, canDropMoveOn } from './fileMove';
import { isOverModalPortal } from '../../utils/dragGuards';
import { FILE_DRAG_TYPE, FOLDER_DRAG_TYPE } from '../../utils/fileDragDrop';
import SearchPanel from '../search/SearchPanel';
import styles from './FileExplorer.module.css';

// Extract the server-provided `error` field on non-OK responses (view-root
// failures carry a specific reason like "ambiguous project name") so the error
// state shows the real cause instead of a bare "Failed to load".
async function readJsonOrThrow(res) {
  if (res.ok) return res.json();
  let reason = `HTTP ${res.status}`;
  try {
    const body = await res.json();
    if (body && typeof body.error === 'string' && body.error) reason = body.error;
  } catch { /* non-JSON error body → keep HTTP status */ }
  throw new Error(reason);
}

function TreeNode({ item, path, depth, onFileClick, expandedPaths, onToggleExpand, currentFile, onFileRenamed, refreshTrigger, onHtmlPreview, onAttachToChat, onInsertPathToChat, onImportFiles, onLaunchWorkspace, project, instance }) {
  const [children, setChildren] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [dragging, setDragging] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef(null);
  const submittingRef = useRef(false);
  const itemRef = useRef(null);
  // Remote-only affordance: when accessed from another machine (server reports
  // _isLocal === false via /api/preferences), "reveal in Finder"-style actions act on
  // the server host, so we offer a browser download instead. Defaults to hidden until
  // preferences load (null) — never flashes on local access.
  const { preferences } = useContext(SettingsContext);
  const isRemote = preferences?._isLocal === false;

  const childPath = path ? `${path}/${item.name}` : item.name;
  const expanded = expandedPaths.has(childPath);
  const isGitIgnored = item.gitIgnored || false;

  const fetchChildren = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(apiUrl(withViewParams(`/api/files?path=${encodeURIComponent(childPath)}`, { project, instance })));
      const data = await readJsonOrThrow(res);
      setChildren(data);
    } catch (e) {
      setError(t('ui.fileExplorer.loadFailed', { reason: e.message }));
    } finally {
      setLoading(false);
    }
  }, [childPath, project, instance]);

  // expanded 变为 true 时自动加载子节点（恢复展开状态 & 从对话点击路径时级联展开）
  useEffect(() => {
    if (item.type === 'directory' && expanded && children === null && !loading) {
      fetchChildren();
    }
  }, [expanded]); // eslint-disable-line react-hooks/exhaustive-deps

  // refreshTrigger 变化时，已展开的目录重新加载子节点
  useEffect(() => {
    if (refreshTrigger > 0 && item.type === 'directory' && expanded && children !== null) {
      fetchChildren();
    }
  }, [refreshTrigger]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = useCallback(async () => {
    if (item.type !== 'directory') {
      // HTML files retain the existing sandboxed iframe preview.
      if (getPreviewKind(childPath) === 'html') {
        if (onHtmlPreview) onHtmlPreview(childPath);
        return;
      }
      // 点击文件，触发回调（Office 文件由上层 onFileClick 回调统一拦截）
      if (onFileClick) onFileClick(childPath);
      return;
    }
    if (expanded) {
      onToggleExpand(childPath);
      return;
    }
    if (children === null) {
      await fetchChildren();
    }
    onToggleExpand(childPath);
  }, [expanded, children, childPath, item, onFileClick, onToggleExpand, fetchChildren, onHtmlPreview]);

  const isDir = item.type === 'directory';
  const isSelected = currentFile && currentFile === childPath;

  // 选中文件时自动滚动到可见区域
  useEffect(() => {
    if (isSelected && itemRef.current) {
      requestAnimationFrame(() => {
        itemRef.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      });
    }
  }, [isSelected]);

  // 进入编辑模式
  const startEditing = useCallback(() => {
    setEditName(item.name);
    setEditing(true);
    submittingRef.current = false;
  }, [item.name]);

  // 编辑模式下自动 focus 并选中文件名（不含扩展名）
  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      const dotIdx = item.name.lastIndexOf('.');
      if (dotIdx > 0 && item.type !== 'directory') {
        inputRef.current.setSelectionRange(0, dotIdx);
      } else {
        inputRef.current.select();
      }
    }
  }, [editing, item.name, item.type]);

  // 提交重命名
  const submitRename = useCallback(async () => {
    if (submittingRef.current) return;
    const trimmed = editName.trim();
    if (!trimmed || trimmed === item.name) {
      setEditing(false);
      return;
    }
    submittingRef.current = true;
    try {
      const res = await fetch(apiUrl(withViewParams('/api/rename-file', { project, instance })), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPath: childPath, newName: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        alert(t('ui.renameFailed', { error: data.error || res.statusText }));
        setEditing(false);
        return;
      }
      setEditing(false);
      if (onFileRenamed) onFileRenamed(childPath, data.newPath);
    } catch (err) {
      alert(t('ui.renameFailed', { error: err.message }));
      setEditing(false);
    }
  }, [editName, item.name, childPath, onFileRenamed, project, instance]);

  // 取消编辑
  const cancelEditing = useCallback(() => {
    setEditing(false);
  }, []);

  // 双击进入编辑模式
  const handleDoubleClick = useCallback((e) => {
    e.stopPropagation();
    if (isSelected) {
      startEditing();
    }
  }, [isSelected, startEditing]);

  // 键盘事件：Enter 进入编辑模式 / F2 进入编辑模式
  const handleKeyDown = useCallback((e) => {
    if (editing) return;
    if ((e.key === 'Enter' || e.key === 'F2') && isSelected) {
      e.preventDefault();
      e.stopPropagation();
      startEditing();
    }
  }, [editing, isSelected, startEditing]);

  // 输入框键盘事件
  const handleInputKeyDown = useCallback((e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitRename();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelEditing();
    }
    e.stopPropagation();
  }, [submitRename, cancelEditing]);

  const handleClick = useCallback((e) => {
    if (editing) {
      e.stopPropagation();
      return;
    }
    toggle();
  }, [editing, toggle]);

  // 拖拽事件处理
  const handleDragStart = useCallback((e) => {
    if (editing) { e.preventDefault(); return; }
    e.dataTransfer.setData('text/plain', childPath);
    e.dataTransfer.setData('text/x-internal-move', '1');
    e.dataTransfer.setData(isDir ? FOLDER_DRAG_TYPE : FILE_DRAG_TYPE, '1');
    e.dataTransfer.effectAllowed = 'copyMove';
    setDragging(true);
  }, [childPath, editing, isDir]);

  const handleDragEnd = useCallback(() => {
    setDragging(false);
  }, []);

  const autoExpandTimer = useRef(null);
  const handleDragOver = useCallback((e) => {
    const isExternal = isExternalFileDrag(e);
    const isInternal = e.dataTransfer.types.includes('text/x-internal-move');
    // 内部移动只接受目录；外部导入接受任意节点（文件节点→导入到父目录）
    if (isInternal && !isDir) return;
    if (!isExternal && !isInternal) return;
    e.preventDefault();
    // 节点接受 drop 后阻止冒泡：否则容器级 onDragOver 会同帧 setExternalDragOver(true)
    // / 覆写 dropEffect，导致视觉闪烁与"拖到空白处=移到根"的语义被错误触发。
    e.stopPropagation();
    e.dataTransfer.dropEffect = isExternal ? 'copy' : 'move';
    setDragOver(true);
    // hover 在折叠目录上 500ms → 自动展开（外部导入和内部移动都支持）
    if (isDir && !expanded && !autoExpandTimer.current) {
      autoExpandTimer.current = setTimeout(() => {
        onToggleExpand(childPath);
        autoExpandTimer.current = null;
      }, 500);
    }
  }, [isDir, expanded, childPath, onToggleExpand]);

  const handleDragLeave = useCallback((e) => {
    // 只在真正离开此节点时才移除高亮（忽略子元素事件冒泡）
    if (itemRef.current && !itemRef.current.contains(e.relatedTarget)) {
      setDragOver(false);
      if (autoExpandTimer.current) { clearTimeout(autoExpandTimer.current); autoExpandTimer.current = null; }
    }
  }, []);

  const handleDrop = useCallback(async (e) => {
    e.preventDefault();
    // 任何已 preventDefault 的 drop 都视为"被节点消费"——同时 stopPropagation 防止冒泡
    // 到容器级 handleContainerDrop 再次触发"移到根"。包含所有 internal early-return 路径。
    e.stopPropagation();
    setDragOver(false);
    // External file drop — 目录节点导入到该目录，文件节点导入到其父目录
    if (isExternalFileDrag(e) && (e.dataTransfer.files.length > 0 || (e.dataTransfer.items && e.dataTransfer.items.length > 0))) {
      // 同步阶段一次性抽取 entry（异步后 items 会失效）
      const topEntries = getTopLevelEntries(e.dataTransfer.items);
      const flatFiles = Array.from(e.dataTransfer.files);
      const targetDir = isDir ? childPath : (childPath.includes('/') ? childPath.substring(0, childPath.lastIndexOf('/')) : '');
      if (onImportFiles) onImportFiles({ topEntries, flatFiles }, targetDir);
      return;
    }
    // Internal move — 守卫与请求走共享模块 ./fileMove(与弹窗 FileBrowserModal 一致)
    const fromPath = e.dataTransfer.getData('text/plain');
    if (!isDir || e.dataTransfer.dropEffect !== 'move' || !canDropMoveOn(fromPath, childPath)) return;
    moveFile(fromPath, childPath, { onFileRenamed, project, instance });
  }, [childPath, isDir, onFileRenamed, onImportFiles, project, instance]);

  // 右键菜单项 — 与远程文件浏览弹窗(FileBrowserModal)共享定义与动作，
  // 按文件类型定制时只需改 fileContextMenu.js / fileContextMenuActions.jsx。
  // The "New Workspace (Session)" item renders where the launch callback is wired
  // (this sidebar and the embedded file-browser modal; never the target browser).
  const contextMenuItems = useMemo(
    () => buildFileContextMenuItems({ isDir, isRemote, name: item.name, allowNewWorkspace: !!onLaunchWorkspace }),
    [isDir, isRemote, item.name, onLaunchWorkspace]);
  const handleMenuClick = useMemo(
    () => createFileMenuHandler({
      path: childPath, name: item.name, isDir, renameMode: 'inline',
      startEditing, onFileRenamed, onAttachToChat, onInsertPathToChat, onLaunchWorkspace, project, instance,
    }),
    [childPath, item.name, isDir, startEditing, onFileRenamed, onAttachToChat, onInsertPathToChat, onLaunchWorkspace, project, instance]);

  const treeItemDiv = (
    <div
      ref={itemRef}
      className={`${styles.treeItem}${isSelected ? ' ' + styles.treeItemSelected : ''}${isGitIgnored ? ' ' + styles.treeItemGitIgnored : ''}${dragging ? ' ' + styles.treeItemDragging : ''}${dragOver ? ' ' + styles.treeItemDragOver : ''}`}
      style={{ paddingLeft: 8 + depth * 16 }}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      draggable={!editing}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <span className={styles.arrow}>
        {isDir ? (
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={styles.arrowIcon} style={{ transform: expanded ? 'rotate(90deg)' : 'none' }}>
            <polyline points="9 6 15 12 9 18"/>
          </svg>
        ) : ''}
      </span>
      <span className={styles.icon}>{getFileIcon(item.name, item.type)}</span>
      {editing ? (
        <input
          ref={inputRef}
          className={styles.fileNameInput}
          value={editName}
          onChange={e => setEditName(e.target.value)}
          onKeyDown={handleInputKeyDown}
          onBlur={submitRename}
          onClick={e => e.stopPropagation()}
        />
      ) : (
        <span className={styles.fileName}>{item.name}</span>
      )}
    </div>
  );

  return (
    <>
      <Dropdown menu={{ items: contextMenuItems, onClick: handleMenuClick }} trigger={['contextMenu']}>
        {treeItemDiv}
      </Dropdown>
      {expanded && loading && (
        <div className={styles.loading} style={{ paddingLeft: 24 + depth * 16 }}>...</div>
      )}
      {expanded && error && (
        <div className={styles.error} style={{ paddingLeft: 24 + depth * 16 }}>{error}</div>
      )}
      {expanded && children && children.map(child => (
        <MemoTreeNode key={child.name} item={child} path={childPath} depth={depth + 1} onFileClick={onFileClick} expandedPaths={expandedPaths} onToggleExpand={onToggleExpand} currentFile={currentFile} onFileRenamed={onFileRenamed} refreshTrigger={refreshTrigger} onHtmlPreview={onHtmlPreview} onAttachToChat={onAttachToChat} onInsertPathToChat={onInsertPathToChat} onImportFiles={onImportFiles} onLaunchWorkspace={onLaunchWorkspace} project={project} instance={instance} />
      ))}
    </>
  );
}

// Both the root map and recursive branches must use the memoized component.
const MemoTreeNode = React.memo(TreeNode);

function FileExplorer({ width, onClose, onFileClick, expandedPaths, onToggleExpand, currentFile, refreshTrigger, onManualRefresh, onFileRenamed, onAttachToChat, onInsertPathToChat, onLaunchWorkspace, project, instance, searchOpen, onToggleSearch, searchGetDirtyPath, onSearchReplaceApplied, onOpenSearchResult }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [htmlPreviewPath, setHtmlPreviewPath] = useState(null);
  const [fileBrowserOpen, setFileBrowserOpen] = useState(false);
  // Remote/container access (server reports _isLocal === false): the OS file
  // manager open is a silent no-op there, so the header folder icon falls back
  // to the in-app web file browser modal instead. Defaults to local behavior
  // until preferences load (null).
  const { preferences } = useContext(SettingsContext);
  const isRemote = preferences?._isLocal === false;
  const [externalDragOver, setExternalDragOver] = useState(false);
  // Search/tree split ratio (embedded search only). null = 50/50 default; the
  // horizontal sash between tree and search drags this within [0.35, 0.8]
  // (the floor keeps the search chrome + a usable results slice visible).
  // Session-scoped (not persisted); resets to 50/50 when the explorer
  // unmounts (panel close), matching its pre-drag behavior.
  const [searchRatio, setSearchRatio] = useState(null);
  // 内部拖动（树内文件拖到容器空白处 = 移到项目根目录）的容器高亮状态。
  // 与 externalDragOver 同帧只可能有一个为 true（容器 dragOver handler 用 isInternal 二选一）。
  const [internalContainerDragOver, setInternalContainerDragOver] = useState(false);
  const mounted = useRef(true);
  const containerRef = useRef(null);
  // 手动刷新按钮的 loading：仅手动点击时置 true，refreshRoot 的 Promise 结束后置 false
  // （无限旋转直到根目录重拉完成；已展开子目录由 TreeNode 各自负责，不在此聚合）。
  // 工具/重命名/搜索替换等其它 bump refreshTrigger 的来源不触发按钮 loading。
  const [refreshing, setRefreshing] = useState(false);
  const manualRefreshRef = useRef(false);

  // 重新加载根目录
  const refreshRoot = useCallback(() => {
    if (!mounted.current) return Promise.resolve();
    // Clear any stale error from a previous project/attempt before reloading —
    // otherwise a failed project A's banner persists over project B's tree
    // (items is set on success but error was never reset).
    setError(null);
    return fetch(apiUrl(withViewParams('/api/files?path=', { project, instance })))
      .then(readJsonOrThrow)
      .then(data => { if (mounted.current) setItems(data); })
      .catch(e => { if (mounted.current) setError(t('ui.fileExplorer.loadFailed', { reason: e.message })); });
  }, [project, instance]);

  const handleManualRefresh = useCallback(() => {
    manualRefreshRef.current = true;
    setRefreshing(true);
    onManualRefresh && onManualRefresh();
  }, [onManualRefresh]);

  useEffect(() => {
    mounted.current = true;

    // 加载根目录（viewed 项目切换时重跑 —— multi-project 2026-10）
    setError(null);
    fetch(apiUrl(withViewParams('/api/files?path=', { project, instance })))
      .then(readJsonOrThrow)
      .then(data => { if (mounted.current) setItems(data); })
      .catch(e => { if (mounted.current) setError(t('ui.fileExplorer.loadFailed', { reason: e.message })); });

    return () => {
      mounted.current = false;
    };
  }, [project, instance]);

  // 工具触发的增量刷新；仅当本次由手动按钮触发时，结束后才清按钮 loading。
  useEffect(() => {
    if (refreshTrigger > 0) {
      const isManual = manualRefreshRef.current;
      manualRefreshRef.current = false;
      Promise.resolve(refreshRoot()).finally(() => {
        if (isManual && mounted.current) setRefreshing(false);
      });
    }
  }, [refreshTrigger]); // eslint-disable-line react-hooks/exhaustive-deps

  // Header 右键菜单与弹窗网格空白区域共用 'container' 定义/动作（同一 builder 保证同步）。
  const headerMenuItems = useMemo(
    () => buildFileContextMenuItems({ isDir: true, isRemote: false, scope: 'container', allowNewWorkspace: !!onLaunchWorkspace }),
    [onLaunchWorkspace]);
  const handleHeaderMenuClick = useMemo(
    () => createFileMenuHandler({
      path: '', name: '', isDir: true, onFileRenamed, onLaunchWorkspace, project, instance,
    }),
    [onFileRenamed, onLaunchWorkspace, project, instance]);

  // Import external files (支持批量文件夹拖入，保留目录结构) — 实现已抽取到
  // ./importFiles 与 FileBrowserModal 共享；这里仅注入本组件的 onFileRenamed。
  const handleImportFiles = useCallback(
    (payload, targetDir) => importFiles(payload, targetDir, { onFileRenamed, project, instance }),
    [onFileRenamed, project, instance]);

  // Container-level drag events for external files
  // dragover 定时器模式：持续收到 dragover 时保持高亮，300ms 无 dragover 则认为拖拽结束
  const dragTimerRef = useRef(null);

  const resetDragState = useCallback(() => {
    if (dragTimerRef.current) { clearTimeout(dragTimerRef.current); dragTimerRef.current = null; }
    setExternalDragOver(false);
    setInternalContainerDragOver(false);
  }, []);

  // 全局 drop/dragend 兜底：确保任何情况下状态都能重置
  useEffect(() => {
    const handler = () => resetDragState();
    document.addEventListener('drop', handler);
    document.addEventListener('dragend', handler);
    return () => {
      document.removeEventListener('drop', handler);
      document.removeEventListener('dragend', handler);
    };
  }, [resetDragState]);

  const handleContainerDragOver = useCallback((e) => {
    // 弹层（antd Modal/Drawer，React 冒泡会穿透 portal）打开时不响应，避免与弹窗自身的拖拽上传冲突
    if (isOverModalPortal(e)) return;
    const isInternal = e.dataTransfer.types.includes('text/x-internal-move');
    const isExternal = isExternalFileDrag(e);
    if (!isInternal && !isExternal) return;
    e.preventDefault();
    if (isInternal) {
      e.dataTransfer.dropEffect = 'move';
      if (!internalContainerDragOver) setInternalContainerDragOver(true);
    } else {
      e.dataTransfer.dropEffect = 'copy';
      if (!externalDragOver) setExternalDragOver(true);
    }
    // 每次 dragover 重置定时器，300ms 内无新 dragover 则清除状态
    if (dragTimerRef.current) clearTimeout(dragTimerRef.current);
    dragTimerRef.current = setTimeout(() => {
      setExternalDragOver(false);
      setInternalContainerDragOver(false);
      dragTimerRef.current = null;
    }, 300);
  }, [externalDragOver, internalContainerDragOver]);

  const handleContainerDrop = useCallback(async (e) => {
    resetDragState();
    if (isOverModalPortal(e)) return;
    // 1) External file drop：保留既有 import 行为（拖外部文件到容器空白处 = 导入到根）
    if (isExternalFileDrag(e)) {
      e.preventDefault();
      e.stopPropagation();
      // 同步阶段一次性抽取 entry（异步后 items 会失效）
      const topEntries = getTopLevelEntries(e.dataTransfer.items);
      const flatFiles = Array.from(e.dataTransfer.files);
      if ((topEntries && topEntries.length > 0) || flatFiles.length > 0) {
        handleImportFiles({ topEntries, flatFiles }, '');
      }
      return;
    }
    // 2) Internal move：拖树内文件到容器空白处 = 移到项目根目录。
    //    TreeNode 内 drop 已 stopPropagation，所以只有"目标 = 空白处"才会走到这里。
    if (!e.dataTransfer.types.includes('text/x-internal-move')) return;
    e.preventDefault();
    const fromPath = e.dataTransfer.getData('text/plain');
    if (!fromPath) {
      // Safari / Firefox 个别版本在 drop 阶段 getData('text/plain') 偶发返空，
      // 用户感知是"拖到空白处啥也没发生"；落一条 warn 便于排查这种平台 bug。
      console.warn('[FileExplorer] internal-move drop with empty fromPath; ignored');
      return;
    }
    const fromDir = fromPath.includes('/') ? fromPath.substring(0, fromPath.lastIndexOf('/')) : '';
    if (fromDir === '') return; // 已在根，no-op（拖回原位无效果，符合直觉）
    if (e.dataTransfer.dropEffect !== 'move') return;
    moveFile(fromPath, '', { onFileRenamed, project, instance });
  }, [handleImportFiles, resetDragState, onFileRenamed, project, instance]);

  // Horizontal sash between the tree and the embedded search panel. Mirrors
  // ChatView's splitDragController lifecycle (document move/up listeners, body
  // cursor + userSelect, teardown on mouseup AND unmount) but stays local:
  // the ratio is session state, no snap lines, no localStorage.
  const searchDragRef = useRef(null);
  const handleSearchSashDown = useCallback((e) => {
    e.preventDefault();
    const sashEl = e.currentTarget;
    // Pointer events + capture cover mouse/touch/pen uniformly (plain mouse
    // events give iPad no move stream), and capture guarantees the up/cancel
    // even when the press is released outside the browser window.
    const pid = e.pointerId;
    const move = (ev) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect || rect.height <= 0) return;
      // Ratio is the SEARCH area's share of the whole explorer (header incl.);
      // clamped so neither tree nor search can be squashed to zero. The floor
      // also keeps at least ~60px for results on realistic panel heights
      // (the fixed search chrome alone is ~97-209px depending on persisted
      // replace/details state).
      const ratio = 1 - (ev.clientY - rect.top) / rect.height;
      setSearchRatio(Math.min(0.8, Math.max(0.35, ratio)));
    };
    const up = () => {
      if (sashEl.hasPointerCapture?.(pid)) sashEl.releasePointerCapture(pid);
      sashEl.removeEventListener('pointermove', move);
      sashEl.removeEventListener('pointerup', up);
      sashEl.removeEventListener('pointercancel', up);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      searchDragRef.current = null;
    };
    searchDragRef.current = { move, up };
    sashEl.setPointerCapture?.(pid);
    sashEl.addEventListener('pointermove', move);
    sashEl.addEventListener('pointerup', up);
    sashEl.addEventListener('pointercancel', up);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
  }, []);

  useEffect(() => () => {
    // Unmount mid-drag: restore document listeners/cursor so the page never
    // gets stuck in row-resize.
    if (searchDragRef.current) searchDragRef.current.up();
  }, []);

  // The sash unmounts with the panel (it renders only while searchOpen). If the
  // panel closes mid-drag (e.g. Escape in an empty query), pointer capture is
  // released and pointerup never reaches the sash — run the teardown so body
  // cursor/userSelect don't stay stuck in row-resize.
  useEffect(() => {
    if (!searchOpen && searchDragRef.current) searchDragRef.current.up();
  }, [searchOpen]);

  return (
    <div ref={containerRef} className={`${styles.fileExplorer}${externalDragOver ? ' ' + styles.fileExplorerDragOver : ''}${internalContainerDragOver ? ' ' + styles.internalDragOverContainer : ''}`} style={{ width }} data-file-explorer data-workspace-panel onDragOver={handleContainerDragOver} onDrop={handleContainerDrop}>
      <div className={styles.header}>
        <Dropdown menu={{ items: headerMenuItems, onClick: handleHeaderMenuClick }} trigger={['contextMenu']}>
          <span className={styles.headerTitle}>
            <OpenFolderIcon apiEndpoint={apiUrl(withViewParams('/api/open-project-dir', { project, instance }))} title={t('ui.openProjectDir')} size={14} onClick={() => setFileBrowserOpen(true)} />
            {t('ui.fileExplorer')}
            {/* 手动刷新：外部 mv/cp/系统级文件变化等 tool_result 感知不到的场景下用户兜底；
                复用既有 refreshTrigger++ 链路（ChatView state.fileExplorerRefresh），TreeNode
                的 useEffect 监听到变化 → 已展开目录全部重拉一次。与「上下文消耗」刷新按钮同款
                antd text 小按钮 + ReloadOutlined，点击后无限旋转直到根目录重拉完成（仅手动时转）。 */}
            {onManualRefresh && (
              <Button
                size="small"
                type="text"
                className={styles.refreshBtn}
                icon={<ReloadOutlined />}
                onClick={handleManualRefresh}
                loading={refreshing}
                disabled={refreshing}
                aria-label={t('ui.fileExplorer.refresh')}
                title={t('ui.fileExplorer.refresh')}
              />
            )}
            {/* Search toggle: replaces the old standalone rail 🔍 entry. Opens the
                SearchPanel embedded below the tree inside this panel (active state
                turns blue); click again to close. stopPropagation keeps the click
                off the surrounding Dropdown's contextMenu area semantics. */}
            {onToggleSearch && (
              <button
                type="button"
                data-search-toggle
                className={searchOpen ? styles.searchToggleActive : styles.searchToggle}
                aria-pressed={!!searchOpen}
                title={t('ui.search')}
                onClick={(e) => { e.stopPropagation(); onToggleSearch(); }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
              </button>
            )}
          </span>
        </Dropdown>
        <button className={styles.headerCloseBtn} onClick={onClose} title="Close">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="11 17 6 12 11 7"/>
            <polyline points="18 17 13 12 18 7"/>
          </svg>
        </button>
      </div>
      {/* Expanded rows cache their children. Never reuse those across instances
          with identical names, even when their root entries also match. */}
      <div className={styles.treeContainer} key={JSON.stringify([project, instance])}>
        {error && <div className={styles.error}>{error}</div>}
        {!items && !error && <div className={styles.loading}>{t('ui.loading')}</div>}
        {items && items.map(item => (
          <MemoTreeNode key={item.name} item={item} path="" depth={0} onFileClick={onFileClick} expandedPaths={expandedPaths} onToggleExpand={onToggleExpand} currentFile={currentFile} onFileRenamed={onFileRenamed} refreshTrigger={refreshTrigger} onHtmlPreview={setHtmlPreviewPath} onAttachToChat={onAttachToChat} onInsertPathToChat={onInsertPathToChat} onImportFiles={handleImportFiles} onLaunchWorkspace={onLaunchWorkspace} project={project} instance={instance} />
        ))}
        {/* Blank area below the list: right-click = the header context menu
            (same 'container' definition). Tree rows have their own Dropdown and
            stop the event from bubbling only via antd Dropdown NOT calling
            stopPropagation — so this spacer must stopPropagation when a click
            lands on it directly; row right-clicks are handled by the row's own
            Dropdown (its rc-trigger handler runs first and preventDefaults). */}
        <Dropdown menu={{ items: headerMenuItems, onClick: handleHeaderMenuClick }} trigger={['contextMenu']}>
          <div
            className={styles.treeBlankArea}
            onContextMenu={(e) => e.stopPropagation()}
          />
        </Dropdown>
      </div>
      {searchOpen && onToggleSearch && (
        // The embedded search area is not a drop target: stop container-level
        // drags here so releasing a tree file (or an OS file) over the search
        // results doesn't silently move/import it into the project root.
        <>
          <div
            className={styles.searchSash}
            onPointerDown={handleSearchSashDown}
            role="separator"
            aria-orientation="horizontal"
            aria-label={t('ui.fileExplorer.resizeSearch')}
            // Not a drop target either (same guard as the search wrapper below):
            // releasing a drag on the 5px divider must not move/import to root.
            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'none'; }}
            onDrop={(e) => { e.preventDefault(); e.stopPropagation(); }}
          />
          <div
            className={`${styles.embeddedSearchWrap}${searchRatio != null ? ' ' + styles.dragged : ''}`}
            style={searchRatio != null ? { height: `${Math.round(searchRatio * 1000) / 10}%` } : undefined}
            onDragOver={(e) => {
              // Reject must preventDefault too: a bare stopPropagation suppresses
              // the container/AppBase handlers that cancel dragover, and an
              // uncancelled dragover makes the browser perform its default drop
              // action (navigating the tab to the dropped file) on release.
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'none';
            }}
            onDrop={(e) => { e.preventDefault(); e.stopPropagation(); }}
          >
            <SearchPanel
              embedded
              className={styles.embeddedSearchPanel}
              onClose={onToggleSearch}
              getDirtyPath={searchGetDirtyPath}
              onReplaceApplied={onSearchReplaceApplied}
              onOpenResult={onOpenSearchResult}
              project={project}
              instance={instance}
            />
          </div>
        </>
      )}
      {htmlPreviewPath && (
        <HtmlPreviewModal path={htmlPreviewPath} onClose={() => setHtmlPreviewPath(null)} project={project} instance={instance} />
      )}
      <FileBrowserModal
        open={fileBrowserOpen}
        onClose={() => setFileBrowserOpen(false)}
        onAttachToChat={onAttachToChat}
        onInsertPathToChat={onInsertPathToChat}
        onFileRenamed={onFileRenamed}
        onLaunchWorkspace={onLaunchWorkspace}
        refreshTrigger={refreshTrigger}
        project={project}
        instance={instance}
      />
    </div>
  );
}

export default React.memo(FileExplorer);
