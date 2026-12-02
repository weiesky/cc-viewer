// DingTalk bridge config API. See server/lib/im/dingtalk-config.js (storage) and
// server/lib/im/dingtalk-bridge.js (the Stream client) for the underlying logic.
//
//   GET  /api/dingtalk/status — public; remote callers get only enabled+hasSecret+connection; an
//                               authenticated remote admin additionally gets process+pid and lastError
//                               (error chip); only the plaintext appSecret stays loopback-only.
//   POST /api/dingtalk/config — admin-only (loopback, or authenticated remote admin); save creds, reload bridge.
//   POST /api/dingtalk/test   — admin-only; validate creds (fetch an access token).
import { loadDingTalkState, saveDingTalkConfig, loadDingTalkConfig } from '../lib/im/dingtalk-config.js';
import { isAdminReq } from '../lib/is-admin.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function readBody(req, deps, cb) {
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > deps.MAX_POST_BODY) req.destroy();
  });
  req.on('end', () => cb(body));
}

async function dingtalkStatus(req, res, parsedUrl, isLocal, deps) {
  // 与 /api/im/:platform/status 一致：worker 报自身在进程适配器状态（manager 据此探活）；
  // 主进程经 manager 报 detached worker 的进程/连接状态。
  let conn;
  let processInfo = null;
  let running;
  if (deps.dingtalk.isWorker) {
    conn = deps.dingtalk.getBridgeStatus();
    running = true; // a worker exists only because it was started
  } else {
    processInfo = await deps.dingtalk.getProcessStatus();
    conn = {
      running: processInfo.running,
      connected: processInfo.connected,
      connectionState: processInfo.connectionState,
      lastError: processInfo.lastError ?? null,
    };
    running = processInfo.running;
  }
  // Start state is runtime (in-memory / liveness-adopted), not a stored preference. Synthesize
  // `enabled` from it so the status chip / settings toggle keep working unchanged.
  const state = { ...loadDingTalkState(), enabled: running };
  res.writeHead(200, JSON_HEADERS);
  if (!isLocal) {
    // Authenticated remote admin (container/cloud): full process/connection state (incl.
    // `lastError` so the header chip can render the real error) — only the plaintext appSecret
    // stays loopback-only (the frontend edit form only reads hasSecret).
    if (isAdminReq(req, isLocal)) {
      res.end(JSON.stringify({
        ...state,
        connection: conn,
        process: processInfo,
        pid: deps.dingtalk.isWorker ? process.pid : (processInfo?.pid ?? null),
      }));
      return;
    }
    // connectionState passes through as-is; lastError stays loopback-only (non-admin remote).
    res.end(JSON.stringify({
      enabled: running,
      hasSecret: state.hasSecret,
      connection: { running: conn.running, connected: conn.connected, connectionState: conn.connectionState },
    }));
    return;
  }
  // 本机(127.0.0.1)= admin / manager 探活：附带明文 appSecret 与 pid（供身份匹配）。
  res.end(JSON.stringify({
    ...state,
    appSecret: loadDingTalkConfig().appSecret,
    connection: conn,
    process: processInfo,
    pid: deps.dingtalk.isWorker ? process.pid : (processInfo?.pid ?? null),
  }));
}

function dingtalkConfigPost(req, res, parsedUrl, isLocal, deps) {
  // Admin-only (loopback, or an authenticated remote admin): an app_secret must never be
  // settable by an unauthenticated LAN client even with a valid token.
  if (!isAdminReq(req, isLocal)) {
    res.writeHead(403, JSON_HEADERS);
    res.end(JSON.stringify({ error: 'Loopback only' }));
    return;
  }
  readBody(req, deps, async (body) => {
    let incoming;
    try { incoming = JSON.parse(body); }
    catch {
      res.writeHead(400, JSON_HEADERS);
      res.end(JSON.stringify({ error: 'Invalid JSON' }));
      return;
    }
    // 发送者白名单为非必填：启用时若 allowStaffIds 为空不再硬拦截（前端弹安全警告）。worker 以
    // --dangerously-skip-permissions 运行，空白名单运行期退化为 bind-first-conversation。打一条
    // 服务端审计（curl/headless 启用走不到前端 toast）；PreToolUse permissions.deny 硬拦截仍生效。
    const staff = Array.isArray(incoming.allowStaffIds)
      ? incoming.allowStaffIds.filter((s) => typeof s === 'string' && s.trim())
      : [];
    // 期望的启动态：enabled 是 START 控制信号（不写盘 —— 启动状态是运行态，跟随主进程）。body 显式携带
    // 则用之，否则保持当前运行态不变（纯配置保存不动进程）。
    const wantEnabled = ('enabled' in incoming) ? !!incoming.enabled : deps.dingtalk.isRunning();
    if (wantEnabled && staff.length === 0) {
      console.warn('[CC Viewer] IM dingtalk enabled with EMPTY allowlist — bind-first-conversation; the first conversation to message can drive this --dangerously-skip-permissions session');
    }
    // saveDingTalkConfig preserves the stored secret when appSecret is empty/omitted. `enabled` is a
    // start signal only — NOT persisted (start state is runtime, follows the main process).
    saveDingTalkConfig({
      appKey: incoming.appKey,
      appSecret: incoming.appSecret,
      allowStaffIds: incoming.allowStaffIds,
      maxChunkChars: incoming.maxChunkChars,
      blockOnSkipPermissions: incoming.blockOnSkipPermissions,
      ackCard: incoming.ackCard,
      cardTemplateId: incoming.cardTemplateId,
      aiCardTemplateId: incoming.aiCardTemplateId,
      aiCardStreamKey: incoming.aiCardStreamKey,
      // Pass through the proxy-profile pin; a client that predates the field omits it, which would
      // let normalize() reset it to ''. Preserve the stored value in that case (mirrors the
      // secret-field "empty = keep" convention) so a legacy full save cannot silently clear the pin.
      proxyProfileId: 'proxyProfileId' in incoming ? incoming.proxyProfileId : loadDingTalkConfig().proxyProfileId,
      // Same version-skew preservation for usageFooter: a legacy full save must not flip it off.
      usageFooter: 'usageFooter' in incoming ? incoming.usageFooter : loadDingTalkConfig().usageFooter,
    });
    // 驱动进程管理器（替代旧的在进程 reloadBridge）：启用→重启 worker，停用→停 worker。
    try {
      if (wantEnabled) await deps.dingtalk.restartProcess();
      else await deps.dingtalk.stopProcess();
    } catch (e) {
      console.error('[CC Viewer] IM config apply failed for dingtalk:', e?.message || e);
    }
    res.writeHead(200, JSON_HEADERS);
    res.end(JSON.stringify({ ...loadDingTalkState(), enabled: wantEnabled, connection: { running: wantEnabled, connected: false, connectionState: 'disconnected' } }));
  });
}

function dingtalkTestPost(req, res, parsedUrl, isLocal, deps) {
  if (!isAdminReq(req, isLocal)) {
    res.writeHead(403, JSON_HEADERS);
    res.end(JSON.stringify({ error: 'Loopback only' }));
    return;
  }
  readBody(req, deps, async (body) => {
    let incoming = {};
    try { incoming = body ? JSON.parse(body) : {}; } catch { /* fall back to stored */ }
    const stored = loadDingTalkConfig();
    const cfg = {
      appKey: incoming.appKey || stored.appKey,
      // empty appSecret → use the stored one (the UI masks it, so edits often omit it)
      appSecret: incoming.appSecret || stored.appSecret,
    };
    if (!cfg.appKey || !cfg.appSecret) {
      res.writeHead(200, JSON_HEADERS);
      res.end(JSON.stringify({ ok: false, detail: 'missing appKey/appSecret' }));
      return;
    }
    const result = await deps.dingtalk.testConnection(cfg);
    res.writeHead(200, JSON_HEADERS);
    res.end(JSON.stringify(result));
  });
}

export const dingtalkRoutes = [
  { method: 'GET', match: 'exact', path: '/api/dingtalk/status', handler: dingtalkStatus },
  { method: 'POST', match: 'exact', path: '/api/dingtalk/config', handler: dingtalkConfigPost },
  { method: 'POST', match: 'exact', path: '/api/dingtalk/test', handler: dingtalkTestPost },
];
