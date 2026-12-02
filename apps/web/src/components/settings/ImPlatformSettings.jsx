import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Switch, Input, Button, Select, Tag, Tooltip, Dropdown, message, Alert } from 'antd';
import { DownOutlined, RightOutlined, QuestionCircleOutlined, PlusOutlined, SettingOutlined, FolderOpenOutlined, FileZipOutlined, FileMarkdownOutlined } from '@ant-design/icons';
import { apiUrl } from '../../utils/apiUrl';
import { imTr as _tr } from '../../utils/imTr';
import { imBadgeModel } from '../../utils/imConnState';
import { skillImportErrorKey } from '../../utils/skillImportErrors';
import { reportSwallowed } from '../../utils/errorReport';
import { getLang } from '../../i18n';
import ImAppendSystemModal from './ImAppendSystemModal';
import ImSkillsModal from './ImSkillsModal';
import styles from './ImPlatformSettings.module.css';

function defaultValue(field) {
  if (field.type === 'tags') return [];
  if (field.type === 'switch') return false;
  if (field.type === 'select') return field.default ?? (field.options?.[0]?.value ?? '');
  if (field.type === 'proxyProfile') return ''; // '' = follow the global default
  return '';
}

// 启动校验：轮询 status 直到 worker 真就绪（state==='ready'）或超时；对齐服务端 BOOT_WINDOW_MS(15s)。
const START_POLL_TIMEOUT_MS = 15000;
const START_POLL_INTERVAL_MS = 500;

// Per-reason copy for the proxy-profile pre-flight warning. reason codes come from
// inspectPiProxyProfile (packages/app/server/lib/im/pi-models.js). Keep in sync with
// PROXY_PROFILE_REASONS there (no shared server↔web module; both sides pinned by tests).
const PROXY_PROFILE_WARN = {
  default: { key: 'ui.im.proxyProfileUnusableDefault', fallback: 'The effective profile is Default (id=max).' },
  'not-found': { key: 'ui.im.proxyProfileUnusableNotFound', fallback: 'The pinned proxy profile “{id}” no longer exists (it may have been deleted).' },
  'no-baseurl': { key: 'ui.im.proxyProfileUnusableNoBaseUrl', fallback: 'Proxy profile “{name}” has no baseURL, so requests cannot be routed.' },
  'no-profile-json': { key: 'ui.im.proxyProfileUnusableNoProfileJson', fallback: 'No proxy profiles exist yet (profile.json is missing or unreadable).' },
};

/**
 * Generic, descriptor-driven IM bridge settings form (see imPlatforms.js). Self-contained:
 * fetches the platform's status on mount and polls every 5s while open so the live connection
 * badge stays fresh. Secret (password) fields are never returned by the server (only hasSecret) —
 * an empty secret field on save means "keep the stored one".
 *
 * 交互模型（用户确认）：配置随输入失焦/变更**自动保存**（仅存盘、不驱动进程），故无「保存」按钮、
 * 无顶部「启用」开关；底部用「启动 / 停止」显式控制 worker 进程。启动后前端轮询 status 直到 worker
 * 真就绪才算成功——状态以「实际进程启动成功」为准（含展示真实服务端口）。
 */
export default function ImPlatformSettings({ descriptor }) {
  const initialValues = useMemo(() => {
    const v = {};
    for (const f of descriptor.fields) v[f.key] = defaultValue(f);
    return v;
  }, [descriptor]);

  const [enabled, setEnabled] = useState(false);
  const [values, setValues] = useState(initialValues);
  const [hasSecret, setHasSecret] = useState(false);
  const [connection, setConnection] = useState(null);
  const [proc, setProc] = useState(null); // { state, port, pid, ... } 仅本机 admin 有；远端为 null
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [personaOpen, setPersonaOpen] = useState(false); // 「模型性格定义」(CC_APPEND_SYSTEM.md) 编辑弹窗
  const [skillsModalOpen, setSkillsModalOpen] = useState(false); // 「SKILL 管理」弹窗
  const [skillsReloadKey, setSkillsReloadKey] = useState(0);     // 新增 skill 成功后 bump，触发管理弹窗重新拉取
  const skillFileInputRef = useRef(null);
  const skillFolderInputRef = useRef(null);
  // Import errors render inline (Alert below the skill row) instead of the global antd
  // message toast: the static message.error called from a native file-dialog callback does
  // not reliably render while the dialog is closing, so users saw no feedback at all.
  const [skillImportError, setSkillImportError] = useState(null);
  // Proxy hot-switch profile options for the 'proxyProfile' field type: fetched once on mount
  // from /api/proxy-profiles. proxyProfiles=null while loading; on failure the select still
  // renders (follow-global + the stored pin) and is flagged with a warning status.
  const [proxyProfiles, setProxyProfiles] = useState(null);
  const [proxyGlobalId, setProxyGlobalId] = useState('max');
  const [proxyLoadFailed, setProxyLoadFailed] = useState(false);
  // Server-side pre-flight verdict from GET status .proxyProfile: { usable, reason, id, name } | null.
  // Refreshed on EVERY successful poll (not only full) so the warning appears/clears within 5s of
  // profile.json or the pin changing. A failed poll keeps the last verdict (config didn't change).
  const [proxyProfileStatus, setProxyProfileStatus] = useState(null);

  const label = (() => { try { return _tr(descriptor.labelKey, null, descriptor.fallback); } catch { return descriptor.fallback; } })();

  // skill 上传到该 IM 的 .claude/skills/（dropdown 三入口共用）。文件夹入口用系统原生目录选择
  // （webkitdirectory），选中后 JSZip 打包走 zip 通道；规范校验由服务端统一完成，前端按错误码映射提示。
  const postSkillImport = async (file) => {
    setSkillImportError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const resp = await fetch(apiUrl(`/api/im/${encodeURIComponent(descriptor.id)}/skills/import`), { method: 'POST', body: form });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        const key = skillImportErrorKey(data.code);
        const reason = key ? _tr(key, null, data.error || resp.statusText) : (data.error || resp.statusText);
        setSkillImportError(_tr('ui.skills.uploadFailed', { reason }, `Failed to add skill: ${reason}`));
        return;
      }
      message.success(_tr('ui.im.skillsRestartHint', null, 'Updated — takes effect after you restart this IM'));
      setSkillsReloadKey((k) => k + 1); // 管理弹窗若开着则刷新
    } catch (err) {
      setSkillImportError(_tr('ui.skills.uploadFailed', { reason: err?.message || 'network' }, 'Failed to add skill'));
    }
  };

  const handleSkillFileSelected = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.zip') && !lower.endsWith('.md')) { setSkillImportError(_tr('ui.skills.invalidType', null, 'Only .zip or SKILL.md')); return; }
    await postSkillImport(file);
  };

  const handleSkillFolderSelected = async (e) => {
    const fileList = e.target.files;
    e.target.value = '';
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const hasRootSkillMd = files.some((f) => {
      const parts = (f.webkitRelativePath || '').split('/');
      return parts.length === 2 && parts[1].toLowerCase() === 'skill.md';
    });
    if (!hasRootSkillMd) { setSkillImportError(_tr('ui.skills.missingSkillMd', null, 'SKILL.md not found')); return; }
    try {
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      for (const f of files) {
        const rel = f.webkitRelativePath || f.name;
        if (!rel || rel.includes('..')) continue;
        zip.file(rel, f);
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      const rootName = (files[0].webkitRelativePath || '').split('/')[0] || 'skill';
      await postSkillImport(new File([blob], `${rootName}.zip`, { type: 'application/zip' }));
    } catch (err) {
      setSkillImportError(_tr('ui.skills.uploadFailed', { reason: err?.message || 'pack failed' }, 'Failed to add skill'));
    }
  };

  const skillAddMenu = {
    items: [
      { key: 'folder', icon: <FolderOpenOutlined />, label: _tr('ui.skills.addFolder', null, 'Select folder'), onClick: () => skillFolderInputRef.current?.click() },
      // 两个菜单项共用同一个隐藏 input，点击前按类型设好 accept，避免「上传 SKILL.md」也能选 zip（反之亦然）。
      { key: 'zip', icon: <FileZipOutlined />, label: _tr('ui.skills.addZip', null, 'Upload .zip'), onClick: () => { if (skillFileInputRef.current) { skillFileInputRef.current.accept = '.zip'; skillFileInputRef.current.click(); } } },
      { key: 'md', icon: <FileMarkdownOutlined />, label: _tr('ui.skills.addMd', null, 'Upload SKILL.md'), onClick: () => { if (skillFileInputRef.current) { skillFileInputRef.current.accept = '.md'; skillFileInputRef.current.click(); } } },
    ],
  };

  // 用 ref 持有最新值，供失焦/变更时的自动保存读取（避免闭包拿到过期 state）。
  const valuesRef = useRef(initialValues);
  const enabledRef = useRef(false);
  const lastSavedSigRef = useRef(null); // 上次已持久化的字段签名，做脏检查避免无谓请求
  const mountedRef = useRef(true);      // 防止启动轮询期间组件卸载后 setState
  const busyRef = useRef(false);        // 启动/停止进行中：暂停 5s 后台轮询，避免与启动轮询竞态

  const writeValues = (next) => { valuesRef.current = next; setValues(next); };
  const setField = (key, val) => writeValues({ ...valuesRef.current, [key]: val });

  // 字段签名（不含 applyProcess，仅业务字段 + enabled）：empty secret 视为「保留」故不计入。
  const fieldSig = useCallback((vals, en) => {
    const o = { enabled: en };
    for (const f of descriptor.fields) {
      if (f.type === 'password') { if (vals[f.key]) o[f.key] = vals[f.key]; }
      else o[f.key] = vals[f.key];
    }
    return JSON.stringify(o);
  }, [descriptor]);

  // 组装 POST body。applyProcess:false=仅存盘(自动保存)；true=保存并驱动进程(启动/停止)。
  const buildBody = (vals, en, applyProcess) => {
    const body = { enabled: en, applyProcess };
    for (const f of descriptor.fields) {
      if (f.type === 'password') { if (vals[f.key]) body[f.key] = vals[f.key]; } // 空 → 服务端保留旧 secret
      else body[f.key] = vals[f.key];
    }
    return body;
  };

  // 统一的 config POST：返回 { ok, detail }，集中错误解析（body 可能非 JSON）。
  const postConfig = useCallback(async (body) => {
    try {
      const r = await fetch(apiUrl(descriptor.endpoints.config), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!r.ok) {
        let detail = '';
        try { const e = await r.json(); detail = e.detail || e.error || ''; } catch { detail = `HTTP ${r.status}`; }
        return { ok: false, detail };
      }
      // Notify the header status chips: a platform that was completely unconfigured (and therefore
      // not polling) may now be configured/enabled, so its chip must re-probe and re-arm its poll.
      try { window.dispatchEvent(new CustomEvent('ccv:im-config-changed', { detail: { id: descriptor.id } })); } catch { /* no-op */ }
      return { ok: true };
    } catch {
      return { ok: false, detail: '' };
    }
  }, [descriptor]);

  // 拉取一次 status；返回解析后的对象（失败返回 null）。full=true 时同步表单字段。
  const fetchStatus = useCallback(async (full) => {
    let d = null;
    let ok = false;
    try {
      const r = await fetch(apiUrl(descriptor.endpoints.status));
      if (r.ok) { d = await r.json(); ok = true; }
    } catch { /* 网络/解析失败 → 下面复位为断连态 */ }
    if (!mountedRef.current) return d;
    if (!ok) {
      // 失败：复位为断连态，绝不保留旧的「已连接」（状态以真实为准）。
      setConnection({ running: false, connected: false });
      setProc(null);
      return null;
    }
    setConnection(d.connection || null);
    setProc(d.process || null);
    // Refresh the proxy-profile verdict on every successful poll (not only full) so the warning
    // tracks profile.json / pin changes within one poll interval. Absent (non-admin remote) → null.
    setProxyProfileStatus(d.proxyProfile ?? null);
    setEnabled(!!d.enabled);
    enabledRef.current = !!d.enabled;
    if (full) {
      setHasSecret(!!d.hasSecret);
      const v = {};
      for (const f of descriptor.fields) {
        const incoming = d[f.key];
        if (f.type === 'tags') v[f.key] = Array.isArray(incoming) ? incoming : [];
        else if (f.type === 'switch') v[f.key] = !!incoming;
        else v[f.key] = incoming ?? defaultValue(f);
      }
      writeValues(v);
      lastSavedSigRef.current = fieldSig(v, !!d.enabled);
    }
    return d;
  }, [descriptor, fieldSig]);

  useEffect(() => {
    mountedRef.current = true;
    fetchStatus(true);
    const id = setInterval(() => { if (!busyRef.current) fetchStatus(false); }, 5000);
    return () => { mountedRef.current = false; clearInterval(id); };
  }, [fetchStatus]);

  // Fetch the global proxy-profile list once for the 'proxyProfile' selector. Uses globalActive
  // (the global default) for the follow-global label — NOT `active`, which is the main UI's
  // workspace pin. Failure is non-fatal: the select still renders with the follow-global option
  // plus the currently-stored pin, flagged with a warning status.
  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl('/api/proxy-profiles'))
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then((d) => {
        if (cancelled) return;
        setProxyProfiles(Array.isArray(d?.profiles) ? d.profiles : []);
        setProxyGlobalId(typeof d?.globalActive === 'string' && d.globalActive ? d.globalActive : 'max');
      })
      .catch((err) => {
        if (cancelled) return;
        // Keep proxyProfiles null on failure: a null list means "not loaded", NOT "empty", so a
        // stored pin is not mislabeled as deleted while the fetch is down (see proxyProfileOptions).
        setProxyLoadFailed(true);
        reportSwallowed('im-settings.proxy-profiles', err);
      });
    return () => { cancelled = true; };
  }, []);

  // 自动保存（失焦/变更触发）：仅当业务字段较上次持久化有变化才发；applyProcess:false 不驱动进程。
  const commit = useCallback(async () => {
    const sig = fieldSig(valuesRef.current, enabledRef.current);
    if (sig === lastSavedSigRef.current) return;
    const { ok, detail } = await postConfig(buildBody(valuesRef.current, enabledRef.current, false));
    if (!ok) { message.error(_tr('ui.im.saveFailed', null, 'Save failed') + (detail ? `: ${detail}` : '')); return; }
    lastSavedSigRef.current = sig;
    setHasSecret((prev) => prev || descriptor.fields.some((f) => f.type === 'password' && valuesRef.current[f.key]));
  }, [descriptor, fieldSig, postConfig]);

  // 变更即保存（select / tags / switch 这类无可靠 blur 的控件）：先写值再提交。
  const setFieldAndCommit = (key, val) => { setField(key, val); commit(); };

  const allowlistField = descriptor.fields.find((f) => f.type === 'tags');
  const isAllowlistEmpty = () => {
    if (!allowlistField) return false;
    const v = valuesRef.current[allowlistField.key];
    return !Array.isArray(v) || v.length === 0;
  };

  const procState = proc?.state;
  // 单按钮的两态：运行中(enabled)显示「停止」，否则显示「启动」；启动/停止过渡期间显示对应态的 loading。
  // starting 期间 enabled 已被乐观置 true，故 starting 优先级高于 enabled，避免过渡时按钮提前翻成「停止」。
  const showStop = stopping || (enabled && !starting);

  const start = async () => {
    setStarting(true);
    busyRef.current = true;
    try {
      // 保存并驱动进程（applyProcess:true）：服务端 restartProcess → spawn 新 worker。
      const { ok, detail } = await postConfig(buildBody(valuesRef.current, true, true));
      if (!ok) { message.error(_tr('ui.im.startFailed', null, 'Start failed') + (detail ? `: ${detail}` : '')); return; }
      setEnabled(true); enabledRef.current = true;
      lastSavedSigRef.current = fieldSig(valuesRef.current, true);
      if (isAllowlistEmpty()) {
        message.warning(_tr('ui.im.savedNoAllowlistWarn', null, 'No sender allowlist set: the first conversation that messages the bot is bound and anyone in it can drive the local session with no approval. Add an allowlist under More settings.'), 8);
      }
      // 轮询 status 直到桥接真连上或超时——这才是「启动成功」的判据。ready 只代表 worker 的
      // HTTP 身份服务就绪，凭证失效时 bridge no-op 而 worker 照样 ready，若以 ready 为判据会
      // 弹出与徽标「运行中，连接中…」矛盾的「已连接」成功提示（与 ImConversationModal 对齐）。
      const deadline = Date.now() + START_POLL_TIMEOUT_MS;
      let ready = false;
      while (Date.now() < deadline) {
        await new Promise((res) => setTimeout(res, START_POLL_INTERVAL_MS));
        if (!mountedRef.current) return;
        const d = await fetchStatus(false);
        if (d?.process?.state === 'ready'
          && (d?.connection?.connected || d?.connection?.connectionState === 'connected')) { ready = true; break; }
      }
      if (!mountedRef.current) return;
      if (ready) message.success(_tr('ui.im.statusConnected', null, 'Connected'));
      else message.error(_tr('ui.im.startFailed', null, 'Start failed: worker did not become ready in time'), 6);
    } finally {
      busyRef.current = false;
      if (mountedRef.current) { setStarting(false); fetchStatus(false); }
    }
  };

  const stop = async () => {
    setStopping(true);
    busyRef.current = true;
    try {
      const { ok, detail } = await postConfig(buildBody(valuesRef.current, false, true));
      if (!ok) { message.error(_tr('ui.im.saveFailed', null, 'Save failed') + (detail ? `: ${detail}` : '')); return; }
      setEnabled(false); enabledRef.current = false;
      lastSavedSigRef.current = fieldSig(valuesRef.current, false);
    } finally {
      busyRef.current = false;
      if (mountedRef.current) { setStopping(false); fetchStatus(false); }
    }
  };

  // 「保存」：仅存盘（applyProcess:false，不驱动进程），与启动/停止解耦。enabled 取当前开关态，
  // 不改 enabled——保存当前表单的凭证/字段，进程是否重启由启动/停止按钮决定。
  const save = async () => {
    // 脏检查：签名（含 enabled）与上次持久化一致则无事可做。
    const sig = fieldSig(valuesRef.current, enabledRef.current);
    if (sig === lastSavedSigRef.current) { message.success(_tr('ui.im.saved', null, 'Saved')); return; }
    setSaving(true);
    busyRef.current = true;
    try {
      const { ok, detail } = await postConfig(buildBody(valuesRef.current, enabledRef.current, false));
      if (!ok) { message.error(_tr('ui.im.saveFailed', null, 'Save failed') + (detail ? `: ${detail}` : '')); return; }
      lastSavedSigRef.current = sig;
      message.success(_tr('ui.im.saved', null, 'Saved'));
      if (isAllowlistEmpty()) {
        message.warning(_tr('ui.im.savedNoAllowlistWarn', null, 'No sender allowlist set: the first conversation that messages the bot is bound and anyone in it can drive the local session with no approval. Add an allowlist under More settings.'), 8);
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };

  const testConn = async () => {
    setTesting(true);
    try {
      const r = await fetch(apiUrl(descriptor.endpoints.test), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildBody(valuesRef.current, enabledRef.current, false)),
      });
      const d = await r.json();
      if (d.ok) message.success(_tr('ui.im.testOk', null, 'Connection OK'));
      else message.error(_tr('ui.im.testFail', null, 'Connection failed') + (d.detail ? `: ${d.detail}` : ''));
    } catch {
      message.error(_tr('ui.im.testFail', null, 'Connection failed'));
    } finally {
      setTesting(false);
    }
  };

  // 状态徽标：以真实进程状态为准（含服务端口）。远端无 process → 回落 connection。
  // Decision logic lives in imBadgeModel (shared with ImConversationModal).
  const renderBadge = () => {
    const m = imBadgeModel({ procState, connection });
    if (!m) return null;
    const portSuffix = m.withPort && proc?.port ? ` :${proc.port}` : '';
    return (
      <Tag color={m.color || undefined}>
        {_tr(m.key, null, m.fallback)}{m.error ? `: ${m.error}` : ''}{portSuffix}
      </Tag>
    );
  };

  // Options for the 'proxyProfile' selector: '' (follow global, labelled with the global default's
  // name) + every profile in profile.json (incl. the built-in max/Default) + the currently-stored
  // pin if it is known to be deleted (so the user can see and re-pick it). Never surfaces profile.apiKey.
  const proxyProfileOptions = useMemo(() => {
    // null = the list is still loading or failed to load — NOT empty. In that state a stored pin
    // must not be mislabeled "Deleted"; show it under its raw id so it stays selectable/preserved.
    const loaded = Array.isArray(proxyProfiles) ? proxyProfiles : null;
    const list = (loaded || []).filter((p) => p && typeof p.id === 'string');
    const globalName = (list.find((p) => p.id === proxyGlobalId)?.name) || (proxyGlobalId === 'max' ? 'Default' : proxyGlobalId);
    const opts = [{
      value: '',
      label: _tr('ui.im.proxyProfileFollowGlobal', { name: globalName }, `Follow global default (${globalName})`),
    }];
    for (const p of list) opts.push({ value: p.id, label: p.name || p.id });
    const pinned = values.proxyProfileId;
    if (pinned && !list.some((p) => p.id === pinned)) {
      opts.push({
        value: pinned,
        label: loaded
          ? _tr('ui.im.proxyProfileDeleted', { id: pinned }, `Deleted: ${pinned}`)
          : pinned,
      });
    }
    return opts;
    // getLang() in deps: _tr output is memoized, so re-render the labels on a live language switch.
  }, [proxyProfiles, proxyGlobalId, values.proxyProfileId, getLang()]);

  const renderField = (f) => {
    if (f.type === 'switch') {
      // 标签精简 + 解释收进 (?) hover 提示（不再整段铺在面板里，由用户按需查看）。
      return (
        <div className={styles.row} key={f.key}>
          <span className={styles.label}>
            {_tr(f.labelKey, null, f.fallback)}
            {f.helpKey && (
              <Tooltip title={_tr(f.helpKey, null, f.helpFallback)}>
                <QuestionCircleOutlined className={styles.helpIcon} />
              </Tooltip>
            )}
          </span>
          <span className={styles.control}><Switch checked={!!values[f.key]} onChange={(v) => setFieldAndCommit(f.key, v)} /></span>
        </div>
      );
    }
    return (
      <div className={styles.field} key={f.key}>
        <label className={styles.fieldLabel}>
          {_tr(f.labelKey, null, f.fallback)}
          {f.required && <span className={styles.required}>*</span>}
          {/* 有 helpKey 时用 (?) 提示替代「选填」徽标：hover 解释字段作用而非只标可选。 */}
          {f.helpKey ? (
            <Tooltip title={_tr(f.helpKey, null, f.helpFallback)}>
              <QuestionCircleOutlined className={styles.helpIcon} />
            </Tooltip>
          ) : f.optional ? (
            <span className={styles.optional}>{_tr('ui.im.optional', null, 'Optional')}</span>
          ) : null}
        </label>
        {f.type === 'text' && (
          <Input value={values[f.key]} onChange={(e) => setField(f.key, e.target.value)} onBlur={commit} placeholder={_tr(f.labelKey, null, f.fallback)} autoComplete="off" />
        )}
        {f.type === 'password' && (
          <Input.Password
            value={values[f.key]}
            onChange={(e) => setField(f.key, e.target.value)}
            onBlur={commit}
            placeholder={hasSecret ? `••••••  ${_tr('ui.im.secretSaved', null, 'Saved (leave blank to keep)')}` : _tr(f.labelKey, null, f.fallback)}
            autoComplete="new-password"
          />
        )}
        {f.type === 'select' && (
          <Select
            value={values[f.key]}
            onChange={(v) => setFieldAndCommit(f.key, v)}
            style={{ width: '100%' }}
            options={f.options.map((o) => ({ value: o.value, label: _tr(o.labelKey, null, o.fallback) }))}
          />
        )}
        {f.type === 'proxyProfile' && (
          <div>
            <Select
              value={values[f.key] || ''}
              onChange={(v) => {
                const changed = v !== values[f.key];
                setFieldAndCommit(f.key, v);
                // Persist-only autosave never restarts the worker; surface the restart requirement
                // only when the worker is currently enabled/running so the change isn't a silent no-op.
                // Worded as "takes effect after restart" (not "saved") so it never contradicts a
                // save-failure toast if the POST rejects.
                if (changed && enabledRef.current) {
                  message.warning(_tr('ui.im.proxyProfileRestartHint', null, 'Proxy profile change takes effect after you restart this IM'), 6);
                }
              }}
              style={{ width: '100%' }}
              options={proxyProfileOptions}
              status={proxyLoadFailed ? 'warning' : undefined}
              placeholder={_tr('ui.im.proxyProfile', null, 'Proxy profile')}
            />
            {proxyLoadFailed && (
              <div className={styles.hint}>{_tr('ui.im.proxyProfileLoadFailed', null, 'Failed to load proxy profiles')}</div>
            )}
          </div>
        )}
        {f.type === 'tags' && (
          <Select
            mode="tags"
            value={values[f.key]}
            onChange={(v) => setFieldAndCommit(f.key, v)}
            tokenSeparators={[',', ' ']}
            placeholder={_tr(f.placeholderKey, null, f.placeholderFallback)}
            style={{ width: '100%' }}
            open={false}
          />
        )}
      </div>
    );
  };

  const mainFields = descriptor.fields.filter((f) => f.section !== 'more');
  const moreFields = descriptor.fields.filter((f) => f.section === 'more');

  // Always-on pre-flight warning: the IM worker runs on Pi and cannot use the official Claude
  // login (OAuth/Default). Driven by the server's verdict; unknown reason still shows the generic
  // message (description omitted). Independent of enabled / worker-run state.
  const proxyWarn = proxyProfileStatus?.usable === false
    ? (PROXY_PROFILE_WARN[proxyProfileStatus.reason] || null)
    : null;

  return (
    <div className={styles.panel}>
      {proxyProfileStatus?.usable === false && (
        <Alert
          type="warning"
          showIcon
          className={styles.proxyWarnBanner}
          message={_tr('ui.im.proxyProfileUnusableWarn', null, 'IM runs on Pi and cannot use the official Claude login (OAuth/Default). Select a custom proxy profile with a baseURL under "Advanced settings → Select model".')}
          description={proxyWarn
            ? _tr(proxyWarn.key, { id: proxyProfileStatus.id || '', name: proxyProfileStatus.name || proxyProfileStatus.id || '' }, proxyWarn.fallback)
            : undefined}
        />
      )}
      <div className={styles.row}>
        <span className={styles.label}>{_tr(descriptor.enable.key, null, descriptor.enable.fallback)}</span>
        <span className={styles.control}>{renderBadge()}</span>
      </div>

      {mainFields.map(renderField)}

      {(moreFields.length > 0 || descriptor.notes?.length > 0) && (
        <button type="button" className={styles.detailsToggle} onClick={() => setShowDetails((v) => !v)}>
          {showDetails ? <DownOutlined /> : <RightOutlined />}
          <span>{_tr('ui.im.moreSettings', null, 'More settings')}</span>
        </button>
      )}
      {showDetails && (
        <div className={styles.details}>
          {moreFields.map(renderField)}
          {/* 模型性格定义：编辑该 IM 工作目录下的 CC_APPEND_SYSTEM.md（弹独立窗口，不关闭配置弹窗）。 */}
          <div className={styles.row}>
            <span className={styles.label}>
              {_tr('ui.im.persona', null, 'Model personality')}
              <Tooltip title={_tr('ui.im.personaHelp', null, "Define the bot's personality and behavior; injected as a system prompt so it's harder to override. Takes effect after you restart this IM (requires a recent Claude build).")}>
                <QuestionCircleOutlined className={styles.helpIcon} />
              </Tooltip>
            </span>
            <span className={styles.control}>
              <Button size="small" onClick={() => setPersonaOpen(true)}>{_tr('ui.im.edit', null, 'Edit')}</Button>
            </span>
          </div>
          {/* ${IM} SKILL 管理：管理该 IM 工作目录下的 .claude/skills（[+添加] 上传 / [管理] 启停）。 */}
          <div className={styles.row}>
            <span className={styles.label}>{label} {_tr('ui.im.skillsRow', null, 'SKILL management')}</span>
            <span className={styles.control} style={{ display: 'inline-flex', gap: 8 }}>
              <Dropdown trigger={['click']} menu={skillAddMenu}>
                <Button size="small" icon={<PlusOutlined />}>{_tr('ui.skills.add', null, 'Add')}</Button>
              </Dropdown>
              <Button size="small" icon={<SettingOutlined />} onClick={() => setSkillsModalOpen(true)}>{_tr('ui.skillManage', null, 'Manage')}</Button>
            </span>
          </div>
          {skillImportError && (
            <div className={styles.row}>
              <Alert
                type="error"
                showIcon
                closable
                message={skillImportError}
                onClose={() => setSkillImportError(null)}
                style={{ width: '100%', padding: '4px 8px', fontSize: 12 }}
              />
            </div>
          )}
          {(descriptor.notes || []).map((n, i) => (
            <div key={i} className={n.kind === 'warn' ? styles.warn : styles.hint}>{_tr(n.key, null, n.fallback)}</div>
          ))}
        </div>
      )}

      <ImAppendSystemModal open={personaOpen} platform={descriptor.id} onClose={() => setPersonaOpen(false)} />
      <ImSkillsModal open={skillsModalOpen} platform={descriptor.id} reloadKey={skillsReloadKey} onClose={() => setSkillsModalOpen(false)} />
      {/* 隐藏文件输入：放在任何 Space/flex 行之外，避免成为 flex item 撑出额外间距。 */}
      <input type="file" ref={skillFileInputRef} style={{ display: 'none' }} accept=".zip,.md" onChange={handleSkillFileSelected} />
      <input type="file" ref={skillFolderInputRef} style={{ display: 'none' }} webkitdirectory="" directory="" onChange={handleSkillFolderSelected} />

      <div className={styles.actions}>
        <Button className={styles.testBtn} onClick={testConn} loading={testing}>{_tr('ui.im.test', null, 'Test connection')}</Button>
        {/* 「保存」仅存盘不驱动进程（applyProcess:false），与启动/停止解耦。 */}
        <Button onClick={save} loading={saving} disabled={starting || stopping}>
          {_tr('ui.im.save', null, 'Save')}
        </Button>
        <Button
          type={showStop ? 'default' : 'primary'}
          danger={showStop}
          loading={starting || stopping}
          onClick={showStop ? stop : start}
        >
          {showStop ? _tr('ui.im.stop', null, 'Stop') : _tr('ui.im.start', null, 'Start')}
        </Button>
      </div>
    </div>
  );
}
