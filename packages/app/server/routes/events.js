// SSE event stream + log-registration / resume / turn-end routes (moved verbatim from server.js).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { _projectName, getLiveLogSource, isContinuedLaunch } from '../interceptor.js';
import { LOG_DIR } from '../../findcc.js';
import { streamRawEntriesAsync } from '../lib/log-stream.js';
import { migrationStatus } from '../lib/v2/migrate-prompt.js';
import { reportSwallowed } from '../lib/error-report.js';
import { sseHead, sseWrite, needsDrain, wireEnd, awaitWireDrain, isWireV3Enabled } from '../lib/wire-compress.js';
import { scopeKeyForProducer } from '../lib/scope-router.js';
import { validateSource } from '../lib/v2/read-boundary.js';
import { framePayloads } from '../lib/v2/cold-frames.js';
import { readV2ColdBundle } from '../lib/v2/meta-rows.js';
import { readV2ShardEntries, isV2SessionDir } from '../lib/v2/adapter.js';
import { initialShardCursor } from '../lib/v2/shard-manager.js';
import { createAttachBufferClient, flushAttachBuffer } from '../lib/attach-buffer.js';
import { resolveSessionDirName, latestMainSessionDir } from '../lib/v2/session-select.js';
import { sanitizePathComponent, normalizeSessionCwd } from '../lib/v2/layout.js';
import { projectKeyForCwd } from '../lib/system-prompt-snapshots.js';
import { listLivePtys } from '../pty-manager.js';
import { findSdkSessionByInstance } from '../lib/sdk-session-index.js';
import { enrichRawIfNeeded } from '../lib/enrich-plan-input.js';
import { validateLogPath } from '../lib/log-management.js';
import { isMainAgentEntry, extractCachedContent } from '../lib/kv-cache-analyzer.js';
import { CONTEXT_WINDOW_FILE, readModelContextSize, buildContextWindowEvent, getContextSizeForModel } from '../lib/context-watcher.js';
import { adaptContextWindow } from '@ccv/core/context-rules';

function turnEndNotify(req, res, parsedUrl, isLocal, deps) {
  if (!isLocal) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Loopback only' }));
    return;
  }
  if (req.headers['x-ccviewer-internal'] !== deps.INTERNAL_TOKEN) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid bridge token' }));
    return;
  }
  let body = '';
  let truncated = false;
  req.on('data', chunk => {
    body += chunk;
    if (body.length > 16384) { truncated = true; req.destroy(); }
  });
  req.on('end', () => {
    if (truncated) {
      console.warn('[turn-end-notify] body exceeded 16KB cap — request destroyed');
      return; // socket already closed by destroy()
    }
    let payload = {};
    let badJson = false;
    try { payload = body ? JSON.parse(body) : {}; }
    catch { badJson = true; console.warn('[turn-end-notify] malformed JSON body'); }
    if (badJson) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return;
    }
    // Per-workspace: resolve the emitting claude's scope (sid→PTY first, cwd
    // fallback, bound last) so the turn_end frame and the immediate turn-active
    // clear land on exactly one workspace's viewers.
    const scope = typeof deps.resolveScopeForHookPayload === 'function'
      ? deps.resolveScopeForHookPayload(payload)
      : { project: '', instance: null };
    deps.scheduleTurnEndBroadcast(payload.sessionId || null, payload.ts || Date.now(), payload.transcriptPath || null, scope);
    // Turn-level loading clears on the RAW Stop POST arrival — the debounced
    // `turn_end` SSE frame (voice-pack semantics) would keep the spinner up for
    // the whole debounce window. Idempotent on the server side. Plan A (2026-12):
    // forward the payload's sessionId so the server can tag-scan and clear the
    // START bucket when START and STOP resolved to different keys (bug②).
    try { deps.onTurnActiveClear?.(scope, payload.sessionId || null); }
    catch (err) { reportSwallowed('turn-end-notify.turn-active-clear', err); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
}

// SessionStart hook notify (session-start-bridge.js): the conversation-switch
// signal for an in-terminal /resume. Same security shape as turnEndNotify
// (loopback-only + internal token + 16KB cap); the actual gating on
// payload.source and the V2Writer re-bind live behind deps.onSessionStartNotify
// (server.js → interceptor.markSessionStart).
function sessionStartNotify(req, res, parsedUrl, isLocal, deps) {
  if (!isLocal) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Loopback only' }));
    return;
  }
  if (req.headers['x-ccviewer-internal'] !== deps.INTERNAL_TOKEN) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid bridge token' }));
    return;
  }
  let body = '';
  let truncated = false;
  req.on('data', chunk => {
    body += chunk;
    if (body.length > 16384) { truncated = true; req.destroy(); }
  });
  req.on('end', () => {
    if (truncated) {
      console.warn('[session-start-notify] body exceeded 16KB cap — request destroyed');
      return; // socket already closed by destroy()
    }
    let payload = {};
    let badJson = false;
    try { payload = body ? JSON.parse(body) : {}; }
    catch { badJson = true; console.warn('[session-start-notify] malformed JSON body'); }
    if (badJson) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return;
    }
    try { deps.onSessionStartNotify(payload); }
    catch (err) { reportSwallowed('session-start-notify.dispatch', err); }
    try { deps.onAutoCompactionSessionStart?.(payload); }
    catch (err) { reportSwallowed('session-start-notify.auto-compaction', err); }
    // Task-checklist boundary: reset on main-agent startup/clear, skipped for
    // subagent events (payload.agentId). Separate deps callback so it is never
    // swallowed by markSessionStart's source early-return.
    try { deps.onTaskSessionBoundary?.(payload); }
    catch (err) { reportSwallowed('task-session-boundary', err); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
}

// Task-event hook notify (task-bridge.js): TaskCreated / TaskCompleted /
// PostToolUse(TaskUpdate) → the task-checklist reducer. Same security shape
// as sessionStartNotify (loopback-only + internal token + 16KB cap); the
// state update + debounced SSE broadcast live behind deps.onTaskEvent
// (server.js → lib/task-state.js).
function taskEventNotify(req, res, parsedUrl, isLocal, deps) {
  if (!isLocal) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Loopback only' }));
    return;
  }
  if (req.headers['x-ccviewer-internal'] !== deps.INTERNAL_TOKEN) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Invalid bridge token' }));
    return;
  }
  let body = '';
  let truncated = false;
  req.on('data', chunk => {
    body += chunk;
    if (body.length > 16384) { truncated = true; req.destroy(); }
  });
  req.on('end', () => {
    if (truncated) {
      console.warn('[task-event] body exceeded 16KB cap — request destroyed');
      return; // socket already closed by destroy()
    }
    let payload = {};
    let badJson = false;
    try { payload = body ? JSON.parse(body) : {}; }
    catch { badJson = true; console.warn('[task-event] malformed JSON body'); }
    if (badJson) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'malformed JSON body' }));
      return;
    }
    try { deps.onTaskEvent?.(payload); }
    catch (err) { reportSwallowed('task-event.dispatch', err); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
}

/**
 * Parse the /events query into the canonical params object — the SINGLE parser shared by
 * both transports (SSE: from the request URL; WS mux: from the `open` frame's raw query
 * string fed through `new URL('?'+qs, …)`), so the two can never drift. Keeping `?limit`
 * absent-vs-0 distinct (absent ⇒ DEFAULT_EVENTS_LIMIT, explicit 0 ⇒ "all") is load-bearing.
 */
export function paramsFromParsedUrl(parsedUrl) {
  const g = (k) => parsedUrl.searchParams.get(k);
  const sidRaw = g('sid');
  const instanceRaw = g('instance');
  const limitRaw = g('limit');
  const shardBeforeRaw = g('shardBefore');
  return {
    sid: (typeof sidRaw === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sidRaw)) ? sidRaw : null,
    project: g('project'),
    instance: (typeof instanceRaw === 'string' && /^ccv-[0-9a-f]+$/.test(instanceRaw)) ? instanceRaw : null,
    since: g('since'),
    cc: parseInt(g('cc'), 10) || 0,
    limitRaw,                       // keep the raw string so "absent" (null) ≠ "explicit 0"
    limitGiven: limitRaw !== null,
    // Sharding (2026-11): when present with ?sid, the cold load reads the
    // frozen `.part<N>` shard older than this journal seq instead of the
    // active session dir.
    shardBefore: (typeof shardBeforeRaw === 'string' && /^\d+$/.test(shardBeforeRaw)) ? parseInt(shardBeforeRaw, 10) : 0,
  };
}

// SSE endpoint
// 构造「有新版」徽标的 SSE 帧（pending = {version, source}）。pending 为空返回 null。
// 抽成纯函数便于单测帧格式；events() 在新连接上调用它补推，使版本徽标跨刷新持续显示。
export function sseUpdateBadgeFrame(pending) {
  return pending
    ? `event: update_major_available\ndata: ${JSON.stringify(pending)}\n\n`
    : null;
}

/**
 * The sink contract — the transport-agnostic target the serve core writes to. An SSE
 * `res` is adapted with `registrable === res`; a WS-mux logical stream provides its own
 * shim (which IS the registrable). Both produce the identical (name, data) frame sequence
 * by construction, because both run through this one function.
 *   sink.write(text) -> bool     opaque SSE byte-append (a load_chunk is split across 3 writes)
 *   sink.alive() -> bool         !destroyed && writable
 *   sink.needsDrain() -> bool    socket-level backpressure signal
 *   sink.awaitDrain() -> Promise resolves on drain / close / error / 30s timeout
 *   sink.registrable             the object pushed into deps.clients (gets _ccvView* stamps)
 */

/**
 * Initial shard cursor for a cold-load source: when the session has frozen
 * shards, the "load earlier history" button needs the entry point — the seq
 * just past the newest frozen shard's cut (i.e. the first seq the ACTIVE dir
 * owns). Returns null when there are no shards. Delegates to shard-manager's
 * shared implementation (cut.json-aware).
 */
function _initialShardCursor(sourceDir) {
  if (!sourceDir || !isV2SessionDir(sourceDir)) return null;
  return initialShardCursor(sourceDir);
}

/**
 * serveEventStream — THE single implementation of one /events stream, behind both the SSE
 * route and the WS-mux stream. Resolves after history + kv/context + the broadcast-list
 * push (so callers awaiting it observe the client registered). Returns { dispose } —
 * dispose is idempotent: clears the per-stream pingTimer and splices the registrable out
 * of deps.clients.
 */
export async function serveEventStream(sink, params, deps) {
  const registrable = sink.registrable;
  const coldRead = new AbortController();
  let closed = false;
  let pingTimer = null;
  // Attach buffer (2026-10): a stand-in client registered in deps.clients during
  // the cold load so live v2 deltas landing in the cold-load→push gap are queued
  // (not broadcast to the not-yet-registered real client, and lost). Replayed
  // through the real sink after load_end, then swapped for the registrable.
  // Declared BEFORE dispose: sink.onClose may fire dispose synchronously on
  // registration, so the variable must be initialized before that hook exists.
  let attachBufferClient = null;
  // Conv coverage of the v3 cold bundle (`native.convSeqs`), used to skip
  // replaying a v3_conv frame the bundle already carried. Stays null on the
  // legacy wire. A failed v3 read closes the stream before the swap.
  let coldConvCoverage = null;
  const dispose = () => {
    if (closed) return;
    closed = true;
    coldRead.abort();
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    const idx = deps.clients.indexOf(registrable);
    if (idx !== -1) deps.clients.splice(idx, 1);
    if (attachBufferClient) {
      const bi = deps.clients.indexOf(attachBufferClient);
      if (bi !== -1) deps.clients.splice(bi, 1);
      try { attachBufferClient.end(); } catch (err) { reportSwallowed('sse.attach-buffer.dispose', err); }
      attachBufferClient = null;
    }
  };
  // Register the close hook at the ENTRY (not after the history stream): a client that
  // disconnects mid-cold-load must still clear the pingTimer and never be pushed — the
  // previous tail-registration leaked the timer and pushed a dead res in that window.
  sink.onClose?.(dispose);
  // Closing the individual stream forces a fresh attach on SSE and WS mux.
  // Never commit a partial cold load or register a client with a missing tail.
  const resync = () => {
    dispose();
    if (sink.alive() && registrable.end) wireEnd(registrable);
    return { dispose };
  };

  // Credit-based bulk write: a cold-load / replay producer must NOT dump a whole
  // multi-MB burst in one tick (the mux queue cap would 1011 the socket). Write one
  // frame, then — if the sink signaled pressure (write returned false, or the socket
  // is behind) — await drain before the next. Aborts on a dead sink. Mirrors the
  // legacy per-entry loop's contract below; resolves to awaitWireDrain on SSE.
  let burstChars = 0;
  const writeBp = async (text) => {
    if (!sink.alive() || attachBufferClient?.overflowed) return false;
    let ok;
    try { ok = sink.write(text); } catch (err) { reportSwallowed('events.cold-write', err); return false; }
    // Fast sinks can keep an entire multi-tab burst in the microtask queue.
    // Give timers and terminal I/O a turn even when drain never fires.
    burstChars += text.length;
    if (!ok || sink.needsDrain()) {
      await sink.awaitDrain();
      burstChars = 0;
    } else if (burstChars >= 512 * 1024) {
      await new Promise(resolve => setImmediate(resolve));
      burstChars = 0;
    }
    return sink.alive();
  };

  const { sidParam, projectParam, instanceParam, sinceParam, ccParam, limitRaw, limitGiven, shardBeforeParam } = {
    sidParam: params.sid,
    projectParam: params.project,
    instanceParam: params.instance,
    sinceParam: params.since,
    ccParam: params.cc,
    limitRaw: params.limitRaw,
    limitGiven: params.limitGiven,
    shardBeforeParam: params.shardBefore,
  };

  // 注意：不要在此处 clients.push(res)！
  // 必须等 load_end + kv_cache + context_window 全部发送完毕后再加入广播列表，
  // 否则 streamRawEntriesAsync 的 setImmediate yield 间隙会让 watcher 的
  // sendToClients 向该客户端推送 live entry，而 load_end 的 setState 会覆盖这些
  // 已处理的 live entry，导致 对话条目"显示→消失→重现"闪烁。
  //
  // Attach buffer (2026-10): the client registered into deps.clients during the
  // cold load is NOT the real res — it is a buffer proxy that never writes the
  // socket. It carries the same view stamps as the registrable, queueing the live
  // deltas owed to this connection while the cold load runs. The real res still
  // receives its first data only after load_end (the anti-flicker invariant is
  // unchanged); the queued frames are replayed at the flush below.

  // SSE 心跳保活：每 30s 发送 ping 事件，防止连接被 OS/代理/浏览器静默断开
  pingTimer = setInterval(() => {
    try { sink.write('event: ping\ndata: {}\n\n'); } catch {}
  }, 30000);

  // server_config: 给前端推一次性的关键运行时常量，让前端 cooldown / debounce 等
  // 模块常量能跟随 server env 自动对齐（避免「server 改了 env、前端写死」漂移）。
  // 见 server.js 顶部 turnEnd debounce 的 SUNSET-MARKER 注释。
  // write 失败要 warn：之前静默吞会让 env override 漂移到前端硬常量 10s 而无人发觉。
  try {
    sink.write(`event: server_config\ndata: ${JSON.stringify({ turnEndDebounceMs: deps.turnEndDebounceMs, wireV3: !!deps.wireV3, build: deps.serverBuild || '' })}\n\n`);
  } catch (err) {
    console.warn(`[server_config] SSE write failed (turnEndDebounceMs=${deps.turnEndDebounceMs}):`, err && err.message);
  }

  // 补推「有新版」徽标：复用启动检查缓存的结果，让刷新/新标签页连上即恢复徽标。
  // 置于 deps.clients.push 之前 → 新客户端仅得一份，不与一次性广播竞态。
  const updFrame = sseUpdateBadgeFrame(deps.pendingMajorUpdate);
  if (updFrame) sink.write(updFrame);

  // 1.7.0 迁移引导（P2）：「正在被查看的项目」仍有未转换的 v1 日志 → 连接即推 migrate_prompt。
  // 是否弹窗由客户端决定（「不再提醒」偏好在客户端；continued=true 时无视 dismissed
  // 再提醒一次——`-c` 续接的对话前半段在旧格式里，不迁移就看不到）。工作区切换后的
  // 提示由 workspaces launch 路由对存量连接广播（本帧只覆盖新连接）。viewedProject
  // (declared below from ?project=) scopes the check to the project the client is
  // actually viewing, not always the bound one.
  try {
    const migProject = projectParam || _projectName || '';
    const mig = migrationStatus(LOG_DIR, migProject);
    if (mig.pending) {
      sink.write(`event: migrate_prompt\ndata: ${JSON.stringify({ ...mig, continued: isContinuedLaunch() })}\n\n`);
    }
  } catch (e) { reportSwallowed('sse.migrate_prompt', e); }

  // 增量加载参数：移动端带 since/cc/project 请求增量数据（sinceParam/ccParam/projectParam
  // 已在头部从 params 解构）。
  // Multi-project (2026-10): a foreign `?project=` (a parallel-project VIEW)
  // may ALSO resume incrementally — the view-state cache keeps the departing
  // project's lastTs and the client returns with `?project=<p>&since=<lastTs>`.
  // The previous `projectMatch` gate forced a full cold reload for any
  // non-bound project (the "slow switch" half of the bug). `?project` already
  // self-declares the view scope, and the cold-source resolution below serves
  // that project's current session read-only without re-binding the server —
  // so the bound-match condition is dropped (cc>0 + a valid date still guard).
  const useIncremental = !!(sinceParam && ccParam > 0 && !isNaN(new Date(sinceParam).getTime()));

  // 分页参数（limitRaw/limitGiven 已在头部从 params 解构，保留 absent≠0 语义）：
  // - mobile 首次加载传 ?limit=200
  // - bare desktop 请求（无任何 query 参数）默认套 DEFAULT_EVENTS_LIMIT
  // - 显式 ?limit=0 表示"我要全量"（保留旧行为入口）
  const limitParamRaw = limitRaw;
  const limitParamGiven = limitGiven;
  const limitParamNum = parseInt(limitParamRaw, 10);
  let effectiveLimit = 0;
  if (!useIncremental) {
    if (limitParamGiven) {
      effectiveLimit = Number.isFinite(limitParamNum) && limitParamNum > 0 ? limitParamNum : 0;
    } else {
      effectiveLimit = deps.DEFAULT_EVENTS_LIMIT;
    }
  }
  const useLimit = effectiveLimit > 0;

  // Cold-load source resolution. Two view scopes, both read-only and NEITHER
  // re-binds the server (the bound project `_projectName` is untouched):
  //  - `?sid=<uuid>`: THAT session's full transcript (incl. pre-attach history)
  //    instead of the single "current" session dir. `?project=<p>` scopes the
  //    sid lookup to project <p>'s dir; without it the lookup scans the bound
  //    project and a foreign sid resolves to null.
  //  - `?project=<p>` (no sid): project <p>'s CURRENT session — the newest
  //    readable, non-teammate session with a main turn — so a parallel-project
  //    chip can be VIEWED without respawning or killing its process.
  // sidParam / instanceParam 已在头部从 params 解构并校验（sid=uuid 形状、instance=ccv-<hex>）。
  // `projectParam` (declared above for the incremental guard) doubles as the view
  // scope. The project this client is VIEWING: the explicit ?project= override,
  // else the bound project. Stamped onto the sink registrable so per-project feeds can
  // route live entries to exactly the clients viewing that project.
  const viewedProject = projectParam || (_projectName || '');
  // Attach buffer: register the stand-in client NOW, in the synchronous segment
  // before the first await (readV2ColdBundle / streamRawEntriesAsync). From here
  // until the flush-and-swap at registration, any live v2 delta routed to this
  // view scope is queued on the proxy instead of being lost to the gap. The
  // proxy carries the same project/instance/sid stamps the registrable will get
  // below, so filterClientsByViewProject/Instance (and the launch reload's
  // project-viewer filter) deliver it exactly this connection's frames — no
  // cross-project / cross-instance / cross-session bleed.
  if (!closed && !shardBeforeParam) {
    attachBufferClient = createAttachBufferClient({
      project: viewedProject || undefined,
      instance: instanceParam || undefined,
      sid: sidParam || undefined,
      maxBytes: deps.attachBufferMaxBytes,
      // Make forced reconnects diagnosable even when CCV_DEBUG is off.
      onOverflow: (bytes) => console.warn(`[events] attach buffer overflowed at ${bytes} bytes; closing stream for resync`),
    });
    deps.clients.push(attachBufferClient);
  }
  const resolveColdSource = () => {
    if (sidParam) {
      const project = projectParam || _projectName;
      if (!project) return null;
      try {
        const projectDir = join(LOG_DIR, sanitizePathComponent(project));
        const dirName = resolveSessionDirName(projectDir, sidParam);
        return dirName ? join(projectDir, 'sessions', dirName) : null;
      } catch (err) {
        reportSwallowed('events.sid-resolve', err, { sid: sidParam });
        return null;
      }
    }
    // No sid: a foreign ?project= resolves to that project's current session
    // (skipForeignLive honors multi-window isolation, same as getLiveLogSource's
    // fallback). When it matches the bound project (or is absent) the standard
    // live source already serves exactly this — return null to take that path.
    // Multi-instance (2026-10-06): an explicit `?instance=` ALSO drives a cold-source pick even
    // when the project IS the bound one — a second same-cwd instance must cold-load ITS OWN
    // latest session, not the bound project's `_currentSid` (which the most-recent instance
    // overwrites). Without this branch the instance filter was unreachable for the bound
    // project and the first paint showed the OTHER instance's conversation.
    if (projectParam && (projectParam !== (_projectName || '') || instanceParam)) {
      try {
        // Same-name isolation (2026-10-07): resolve the TARGET instance's owning cwd so the
        // cold-load fallback can be scoped to it (two cross-dir same-basename projects share
        // this basename pool). The live PTY record's cwd is the same spawn cwd the writer
        // stamped into meta.cwd (its `s.cwd`) — so compare after the same lexical normalize.
        // Instance dead / no live record / lookup failure → '' → no cwd filter
        // (conservative, identical to today's whole-pool fallback; never mis-excludes history).
        let targetCwd = '';
        // forceNew (2026-11): a brand-new instance ("New Workspace (Session)") carries the
        // `freshLaunch` mark — on its PTY record (PTY mode) or its SDK session row (SDK mode,
        // projected through listSdkSessions). Suppress the same-cwd cold-load fallback for it
        // so the view starts EMPTY instead of serving the old conversation. Server-authoritative,
        // so it holds for a reload or a second tab, not just the launching client. Lookup
        // failure / dead record → false → today's fallback (sid-not-found handles a dead one).
        let suppressFallback = false;
        if (instanceParam) {
          try {
            const ptyRec = listLivePtys().find((p) => p && p.instanceKey === instanceParam);
            const sdkRec = findSdkSessionByInstance(instanceParam);
            const rec = ptyRec || sdkRec;
            targetCwd = rec && rec.cwd ? normalizeSessionCwd(rec.cwd) : '';
            suppressFallback = !!((ptyRec && ptyRec.freshLaunch) || (sdkRec && sdkRec.freshLaunch));
          } catch (err) { targetCwd = ''; suppressFallback = false; reportSwallowed('events.target-cwd', err); }
        }
        return latestMainSessionDir(join(LOG_DIR, sanitizePathComponent(projectParam)), { skipForeignLive: true, instanceKey: instanceParam || '', targetCwd, suppressFallback }) || null;
      } catch (err) {
        reportSwallowed('events.project-resolve', err, { project: projectParam });
        return null;
      }
    }
    return null;
  };
  const viewColdDir = resolveColdSource();
  // Silent-fallback guard (design: never silently fall back). A `?sid=<uuid>`
  // that resolves to null (the session dir was /clear-pruned or quota-cleaned)
  // must NOT fall through to the live current session while the client believes
  // it attached — tell the client explicitly so it can toast + auto-detach.
  const sidNotFound = !!(sidParam && !viewColdDir);
  if (sidNotFound) {
    try { sink.write(`event: sid-not-found\ndata: ${JSON.stringify({ sid: sidParam, ts: Date.now() })}\n\n`); } catch { }
  }
  // Multi-instance (2026-10-06): an explicit `?instance=` that resolves to NO session dir must
  // likewise NOT silently fall through to the bound project's current session (the instance
  // filter excludes legacy/other-instance dirs, so an empty result would otherwise show the
  // WRONG project's/instance's conversation). Tell the client explicitly (same posture as
  // sid-not-found) so it can surface an empty state instead of cross-project bleed.
  //
  // Liveness-aware (2026-10-10): a NEWLY created workspace's claude is alive but has not
  // sent its first request yet, so it legitimately has no session dir. Flagging that as an
  // error made the client detach back to the bound project — and the cold load below then
  // streamed the BOUND project's current session (cross-project bleed). A LIVE instance
  // therefore gets an EMPTY view instead: the cold stream is pinned to the empty source
  // (load_start{total:0} → load_end, no chunks), the client stays on this instance, and the
  // per-project live feed streams its first turn in place the moment the PTY writes its
  // first session dir. Only a DEAD instance keeps the explicit sid-not-found posture (the
  // client toasts + auto-detaches to the bound view — unchanged from before this fix).
  // forceNew (2026-11) reaches this same empty view a third way: the freshLaunch mark makes
  // resolveColdSource return null (suppressFallback), so a same-cwd twin's OLD conversation
  // is never served to the brand-new instance.
  const instanceNoSession = !!(instanceParam && !sidParam && !viewColdDir);
  let instanceAlive = false;
  if (instanceNoSession) {
    try {
      instanceAlive = listLivePtys().some((p) => p && p.instanceKey === instanceParam)
        || !!findSdkSessionByInstance(instanceParam);
    } catch (err) {
      // Lookup failure degrades to the explicit dead-instance posture (never
      // silently blank the client on a lookup error).
      instanceAlive = false;
      reportSwallowed('events.instance-live', err, { instance: instanceParam });
    }
  }
  if (instanceNoSession && !instanceAlive) {
    try { sink.write(`event: sid-not-found\ndata: ${JSON.stringify({ sid: null, instance: instanceParam, reason: 'instance-no-session', ts: Date.now() })}\n\n`); } catch { }
  }
  // When a view-scoped dir was requested AND resolved, it replaces the live-source
  // cold load; otherwise fall back to the standard single-current-session source.
  const coldSource = viewColdDir || null;
  // An instance with no session dir has NO legitimate cold source — pin EVERY cold
  // read to the literal empty source, whether the instance is alive (empty live view:
  // the per-project feed streams its first turn in place once written) or dead (the
  // client detaches on the sid-not-found above; the cold frames would be dropped by
  // its stale guard anyway). Both fallback sites below (`coldSource || getLiveLogSource()`,
  // on the legacy wire AND the v3 wire) would otherwise resolve the BOUND project's
  // current session — the exact cross-project bleed this guard exists to stop.
  const emptyLiveView = instanceNoSession;
  // A client viewing a non-bound project needs that project's live feed running
  // (its PTY is alive but its feed is lazy). Start it idempotently; the feed's
  // per-project client filter keeps its entries scoped to this project's viewers.
  if (viewedProject && viewedProject !== (_projectName || '') && typeof deps.ensureProjectFeed === 'function') {
    try { deps.ensureProjectFeed(viewedProject); } catch (err) { reportSwallowed('events.ensure-feed', err, { project: viewedProject }); }
  }

  // KV-Cache / context_window 追踪（扫描全量条目，不受 since 过滤影响）
  let latestKvCache = null;
  let latestContextWindow = null;
  let pushedContextWindow = false;
  // 只记忆最后 K 条 mainAgent 候选原始字符串，Pass 1 结束后 newest-first 结构化校验
  // （isMainAgentEntry），最多 parse K 次。旧逻辑在 onScan 里对每条 mainAgent raw 全量
  // JSON.parse —— `-c` 大会话日志里多个数十 MB 的 checkpoint 会让每次 SSE 连接阻塞
  // event loop 数秒（Windows 卡死主因之一）。
  // ring=3 的容错意义：团队会话末尾常有连续 teammate 伪 mainAgent 条目，单记忆位会被
  // 挤掉真实 mainAgent；子串预过滤的理论误伤（键/值恰为 "teammate" 的真实条目）也由
  // 环内更早候选兜底。
  // KEEP IN SYNC: server/lib/v2/adapter.js MAINAGENT_RING_DEPTH — on the v2 path
  // the adapter's mainAgentRing (that depth) wholesale REPLACES this ring, so a
  // mismatch would silently give v1 and v2 sessions different candidate depths.
  const MAINAGENT_SCAN_RING = 3;
  const mainAgentRawRing = [];

  // Wire v3 (V3.S5): flagged + v2 source ⇒ the legacy full-entry cold stream
  // is REPLACED by rows + native lines (the byte win); the client assembler
  // rebuilds entries locally. v1 legacy files keep the entry pipeline.
  // A shardBefore cold read is a legacy-shape stream over ONE frozen shard —
  // never the v3 native bundle (the client renders it as a "load earlier"
  // prepend, not a fresh baseline).
  const _v3Src = (deps.wireV3 && !emptyLiveView && !shardBeforeParam) ? (coldSource || getLiveLogSource()) : null;
  const v3Cold = !!(_v3Src && existsSync(join(_v3Src, 'journal.jsonl')));

  // Sharding (2026-11): ?sid=<uuid>&shardBefore=<seq> serves the frozen
  // `.part<N>` shard immediately older than that seq, as a self-contained
  // window with its own baseline (the shard's incremental snapshot replays to
  // the cut state). Live append is untouched — the live feed only ever reads
  // the active dir.
  if (shardBeforeParam > 0 && viewColdDir && isV2SessionDir(viewColdDir)) {
    try {
      const shardRes = await readV2ShardEntries(viewColdDir, { beforeSeq: shardBeforeParam, limit: useLimit ? effectiveLimit : 0, cached: false });
      sink.write(`event: load_start\ndata: ${JSON.stringify({
        total: shardRes.totalCount,
        incremental: false,
        hasMore: shardRes.hasMore,
        oldestTs: shardRes.oldestTimestamp || '',
        // prepend:true tells the client this is a "load earlier" load — buffer
        // chunks separately and PREPEND at load_end, never reset the baseline.
        shard: { partIndex: shardRes.partIndex, oldestSeq: shardRes.oldestSeq, hasMore: shardRes.hasMore, prepend: true },
      })}\n\n`);
      for (const raw of shardRes.entries) {
        if (!sink.alive()) break;
        const out = enrichRawIfNeeded(raw);
        const body = out.includes('\n') ? out.replace(/\n/g, '') : out;
        if (!(await writeBp(`event: load_chunk\ndata: [${body}]\n\n`))) return resync();
      }
    } catch (err) {
      reportSwallowed('events.shard-load', err, { sid: sidParam, shardBefore: shardBeforeParam });
      return resync();
    }
    sink.write(`event: load_end\ndata: {}\n\n`);
    return;
  }

  // S6b: the cold-load source is the current v2 session dir when the v2
  // writer is active (adapter stream), else the v1 file.
  // serveInFlight follows the wire: the legacy entry stream ships the
  // in-flight placeholder, which the client batch gate still blocks — the
  // previous conversation is the better cold load there (interceptor.js
  // getLiveLogSource header comment).
  // Initial shard cursor for the "load earlier history" button: computed once
  // from the cold source. oldestSeq is REFINED in onReady to the delivered
  // window's oldest seq (a limit-truncated cold window must not skip the active
  // shard's own pre-window prefix by jumping straight to the frozen cut).
  const _coldShardCursor = shardBeforeParam ? null : _initialShardCursor(emptyLiveView ? null : (coldSource || getLiveLogSource()));

  const coldLoadResult = v3Cold ? null : await streamRawEntriesAsync(emptyLiveView ? '' : (coldSource || getLiveLogSource({ serveInFlight: !!deps.wireV3 })), async (raw) => {
    // 直接发送原始 JSON 字符串，不做 parse/reconstruct/stringify
    // ExitPlanMode V2 空 input 的条目按需补全 plan / planFilePath，其它原样透传
    if (!sink.alive()) return;
    const out = enrichRawIfNeeded(raw);
    // SSE data 字段不允许裸换行，去除 pretty-printed JSON 的换行
    // 写入路径整体 try-catch 兜底：连接在 write 之间被对端 RST/destroy 时不至于
    // 把 EPIPE 抛穿 async callback；sink 的 close/error 已会做 clients 数组清理。
    let drained = true;
    try {
      sink.write('event: load_chunk\ndata: [');
      const ok = sink.write(out.includes('\n') ? out.replace(/\n/g, '') : out);
      sink.write(']\n\n');
      // Two pressure signals: `ok` is the write target's input buffer (the ENCODER on
      // compressed SSE paths), sink.needsDrain() is the socket itself. sink.awaitDrain()
      // below waits on whichever stream actually applies the pressure.
      drained = ok && !sink.needsDrain();
    } catch {
      return;
    }
    // 写缓冲满则等 drain（或 close/error/超时任一 fulfill），防止浏览器侧 renderer OOM。
    // helper 内部会在 fulfill 时把另外两个监听器从 sink 上摘掉，避免 N 次 backpressure
    // 累积出 N 个 stale close/error listener 触发 MaxListenersExceededWarning。
    if (!drained) {
      await sink.awaitDrain();
    }
  }, {
    since: useIncremental ? sinceParam : undefined,
    limit: useLimit ? effectiveLimit : undefined,
    // Stamp per-message ts onto the window-start checkpoint so the client's prompt nav can anchor
    // folded prompts (positional backfill; chat cold-load only — export/upload paths stay verbatim).
    stampCheckpointTs: true,
    onScan: (raw) => {
      // 只做子串检测 + 入环，不 parse（巨型 checkpoint 逐条 parse 会阻塞 event loop）。
      // teammate 条目恒带 "teammate" 字段，子串预过滤减少环污染；结构化判定留给
      // Pass 1 结束后的 newest-first 校验（isMainAgentEntry），预过滤误伤由环容错。
      if ((raw.includes('"mainAgent":true') || raw.includes('"mainAgent": true')) &&
          !raw.includes('"teammate"')) {
        mainAgentRawRing.push(raw);
        if (mainAgentRawRing.length > MAINAGENT_SCAN_RING) mainAgentRawRing.shift();
      }
    },
    onReady: ({ totalCount, hasMore, oldestTs, oldestSeq }) => {
      // Pass 1 完成、Pass 2 开始前：发送 load_start
      // 增量模式下不显示 loading 遮罩，非增量模式显示进度
      const loadStartData = { total: totalCount, incremental: !!useIncremental };
      // An instance with no session dir (new workspace / pruned while alive):
      // flag the empty view so the client invalidates any view-cache snapshot it
      // restored for this scope — otherwise an incremental `?since&cc=` resume
      // would merge an empty delta onto the CACHED (now-deleted) conversation and
      // keep rendering it. load_end fires right after with zero chunks.
      if (emptyLiveView) loadStartData.empty = true;
      // 分页模式下附加 hasMore/oldestTs（增量模式由客户端从缓存自行判断）
      if (useLimit) {
        loadStartData.hasMore = !!hasMore;
        loadStartData.oldestTs = oldestTs || '';
      }
      // Initial shard cursor — refined to the DELIVERED window's oldest seq so
      // the first "load earlier" read covers the active shard's own pre-window
      // prefix before jumping to the frozen shards (no middle gap).
      if (_coldShardCursor) {
        const refined = { ..._coldShardCursor };
        if (typeof oldestSeq === 'number' && oldestSeq > 0) refined.oldestSeq = oldestSeq;
        loadStartData.shard = refined;
      }
      sink.write(`event: load_start\ndata: ${JSON.stringify(loadStartData)}\n\n`);
    },
  });

  // Wire v3 (V3.S2/S4/S5): cold rows + native lines land BEFORE load_end so
  // the flagged client can assemble its window in the same load cycle. The
  // legacy chunk stream was skipped above (v3Cold) — load_start is emitted
  // here from the rows metadata instead.
  if (v3Cold) {
    try {
      const src = _v3Src;
      // Single-flighted bundle (review P2-b): a reconnect storm coalesces to
      // one journal fold + one native read per (dir, window). `since` scopes
      // an incremental reconnect to the delta window (review P1-2) — the
      // client upserts those rows instead of resetting the list.
      const { meta, native, mainAgentRing, sources } = await readV2ColdBundle(src, {
        signal: coldRead.signal,
        stream: true,
        limit: useLimit ? effectiveLimit : 0,
        since: useIncremental ? sinceParam : null,
        // Stamp the positional ts seed onto the window's first mainAgent row so the prompt nav
        // can anchor folded prompts (chat cold-load only — export/upload paths stay verbatim).
        stampCheckpointTs: true,
      });
      // Conv coverage for the attach buffer flush: replayed v3_conv frames whose
      // seq the cold bundle already carried are skipped (client conv replay is
      // protected from duplicate delivery).
      coldConvCoverage = (native && native.convSeqs) || null;
      // Both inline frames and deferred ranges carry exact UTF-16 lengths.
      const rowsPayload = JSON.stringify({ rows: meta.rows, totalCount: meta.totalCount, hasMore: meta.hasMore, oldestTs: meta.oldestTimestamp, incremental: !!useIncremental });
      let v3Bytes = rowsPayload.length;
      for (const p of native.convPayloads) v3Bytes += p.length;
      for (const p of native.respPayloads) v3Bytes += p.length;
      const loadStartData = { total: meta.totalCount, incremental: !!useIncremental, v3Bytes };
      // Same empty-view flag as the legacy onReady path above (unreachable on the
      // v3 wire today — an empty source is never a v2 dir — but kept symmetric).
      if (emptyLiveView) loadStartData.empty = true;
      if (useLimit) {
        loadStartData.hasMore = !!meta.hasMore;
        loadStartData.oldestTs = meta.oldestTimestamp || '';
      }
      const cursor = _initialShardCursor(src);
      if (cursor) {
        // The shard cursor belongs to the leader. Teammate seqs are local.
        let oldest = Infinity;
        for (const row of meta.rows) {
          if (row.sessionId === cursor.sid && row.seq > 0) oldest = Math.min(oldest, row.seq);
        }
        if (Number.isFinite(oldest)) cursor.oldestSeq = oldest;
        else if (meta.leaderNextSeq > cursor.oldestSeq) cursor.oldestSeq = meta.leaderNextSeq;
        loadStartData.shard = cursor;
      }
      if (!await writeBp(`event: load_start\ndata: ${JSON.stringify(loadStartData)}\n\n`)) return resync();
      if (!await writeBp(`event: v2_requests\ndata: ${rowsPayload}\n\n`)) return resync();
      for (const payload of framePayloads(native.convPayloads)) {
        if (!await writeBp(`event: v3_conv\ndata: ${payload}\n\n`)) return resync();
      }
      for (const payload of framePayloads(native.respPayloads)) {
        if (!await writeBp(`event: v3_resp\ndata: ${payload}\n\n`)) return resync();
      }
      // A rotation during a backpressured transfer invalidates the batch.
      for (const source of sources) validateSource(source);
      mainAgentRawRing.push(...mainAgentRing);
    } catch (err) {
      if (closed) return { dispose };
      reportSwallowed('sse.v2_requests', err);
      return resync();
    }
  }

  if (closed || !sink.alive() || attachBufferClient?.overflowed) return resync();
  sink.write(`event: load_end\ndata: {}\n\n`);

  // S10a: v2 sources no longer invoke onScan (the two-pass window never
  // stringifies out-of-window entries) — the adapter returns the newest-main
  // raws as `mainAgentRing` instead. v1 sources still fill the ring via onScan.
  if (Array.isArray(coldLoadResult?.mainAgentRing) && coldLoadResult.mainAgentRing.length > 0) {
    mainAgentRawRing.length = 0;
    mainAgentRawRing.push(...coldLoadResult.mainAgentRing);
  }

  // Pass 1 入环的候选 newest-first 校验 + parse（≤K 次）。kv_cache 与 context_window
  // 各自取"最新一条能提供该值的真实 mainAgent"—— 与旧版逐条覆盖语义等价（环深度内）。
  for (let ri = mainAgentRawRing.length - 1; ri >= 0 && (!latestKvCache || !latestContextWindow); ri--) {
    try {
      const entry = JSON.parse(mainAgentRawRing[ri]);
      if (!isMainAgentEntry(entry)) continue;
      if (!latestKvCache) {
        const cached = extractCachedContent(entry);
        if (cached) latestKvCache = cached;
      }
      if (!latestContextWindow) {
        const usage = entry.response?.body?.usage;
        if (usage) {
          const contextSize = getContextSizeForModel(entry);
          const cw = buildContextWindowEvent(usage, contextSize);
          if (cw) latestContextWindow = cw;
        }
      }
    } catch { }
  }

  // 发送最新 MainAgent 的 KV-Cache 和 context_window
  if (latestKvCache) {
    sink.write(`event: kv_cache_content\ndata: ${JSON.stringify(latestKvCache)}\n\n`);
  }
  if (latestContextWindow) {
    sink.write(`event: context_window\ndata: ${JSON.stringify(latestContextWindow)}\n\n`);
    pushedContextWindow = true;
  }
  // Fallback: no MainAgent in log (e.g. fresh session after -c), read context-window.json.
  // Skipped for an empty live view: CONTEXT_WINDOW_FILE is a single GLOBAL file (not
  // project-scoped), so pushing it here would paint another project's usage onto a
  // brand-new workspace. The first real main turn pushes a genuine measurement instead.
  // Per-workspace: the same global-file constraint applies to ANY non-bound view —
  // a parallel project's viewers must not see the bound project's global fallback
  // either (their live feed pushes their own measurement on the next main turn).
  const viewedIsBound = !viewedProject || viewedProject === (_projectName || '');
  if (!pushedContextWindow && !emptyLiveView && viewedIsBound) {
    try {
      const cwRaw = readFileSync(CONTEXT_WINDOW_FILE, 'utf-8');
      const cwFile = JSON.parse(cwRaw);
      if (cwFile?.context_window) {
        // Recalculate with correct context size from model.id
        const { contextSize } = readModelContextSize();
        const cw = cwFile.context_window;
        const inputTokens = cw.total_input_tokens || 0;
        const outputTokens = cw.total_output_tokens || 0;
        const totalTokens = inputTokens + outputTokens;
        // 自适应纠偏:与 buildContextWindowEvent 同源(context-rules.adaptContextWindow),
        // 避免这条 fallback 与已纠偏的主路径产出不一致的血条。
        const effectiveSize = adaptContextWindow(contextSize, inputTokens);
        const usedPct = effectiveSize > 0 ? Math.round((totalTokens / effectiveSize) * 100) : 0;
        const data = { ...cw, context_window_size: effectiveSize, used_percentage: usedPct, remaining_percentage: 100 - usedPct };
        sink.write(`event: context_window\ndata: ${JSON.stringify(data)}\n\n`);
      }
    } catch { }
  }

  // 历史数据 + KV-Cache + context_window 全部发送完毕后，才将客户端加入广播列表。
  // 这样 watcher 的 sendToClients 不会在 load 阶段向该客户端推送 live entry。
  // Stamp the viewed project so per-project feeds route live entries to exactly
  // the clients viewing that project (unset ⇒ the bound project, the default).
  // Stamped on the REGISTRABLE (the object in deps.clients): for SSE that is the res
  // itself; for a WS-mux stream it is the per-stream shim (never the shared socket).
  if (viewedProject) registrable._ccvViewProject = viewedProject;
  // Multi-instance: stamp the viewed instance too, so a same-cwd project's live feed can
  // route each instance's entries to exactly the clients viewing THAT instance (unset ⇒
  // instance-agnostic, the pre-multi-instance default).
  if (instanceParam) registrable._ccvViewInstance = instanceParam;
  // Attached-session views: a project-level launch reload must never replace an
  // attached transcript (the project identity on the frames cannot distinguish
  // the two), so the launch fan-out drops every sid-stamped client.
  if (sidParam) registrable._ccvViewSid = sidParam;
  // Push-guard: a client whose close fired mid-cold-load (dispose already ran via the
  // entry-registered onClose hook) must NOT be re-added to the broadcast list.
  //
  // Attach buffer flush + swap: replay every live delta queued during the cold
  // load (in emission order, conv-covered frames skipped), then swap the proxy
  // for the real registrable. The replay is awaited (credit-based: it paces into
  // a congested socket instead of dumping a multi-MB burst), and the proxy stays
  // registered throughout so frames landing mid-replay are appended + replayed in
  // order. The proxy→registrable swap happens synchronously inside onDrained (no
  // yield after the final replay write) — no broadcast can interleave between the
  // last replay and the swap, so nothing is double-sent or lost. `closed` is
  // RE-CHECKED after the await: a client that disconnects mid-flush must NOT have
  // its (now-destroyed) registrable pushed into the broadcast list.
  if (!closed) {
    const removeProxy = () => {
      if (attachBufferClient) {
        const bi = deps.clients.indexOf(attachBufferClient);
        if (bi !== -1) deps.clients.splice(bi, 1);
        attachBufferClient._clear();
      }
    };
    await flushAttachBuffer(sink, attachBufferClient, coldConvCoverage,
      () => {                                // onDrained: swap proxy → registrable atomically
        if (closed) { removeProxy(); return; }  // client died mid-flush: drop, do not register
        removeProxy();
        deps.clients.push(registrable);
      },
      resync);                               // abort a broken replay, including overflow during drain
  }
  attachBufferClient = null;
  if (closed) return { dispose };

  // 任务清单快照补推：内存态不在冷加载数据里，页面刷新/重连后横条要等下一次
  // 任务事件才恢复 —— 连接建立即推一份当前快照（空列表也推，清掉客户端残留）。
  // Per-workspace: the snapshot comes from the VIEWED scope's bucket, so a
  // parallel view never receives the bound project's checklist (and vice versa).
  // The scope key is built by the SAME normalizer the producers use (bound
  // collapses to ''), so a bound view and its producer always meet in one bucket.
  // case① (2026-12): a FOREIGN same-basename view (e.g. ?project=work&instance=
  // ccv-B, /b/work while bound /a/work) must keep its instance so the replay reads
  // ITS OWN bucket, not the bound '' bucket. Resolve the view's cwd from its live
  // record (same pick as the cold-load's targetCwd) and pass it to the normalizer.
  let _viewCwd = null;
  if (instanceParam) {
    try {
      const ptyRec = listLivePtys().find((p) => p && p.instanceKey === instanceParam);
      const sdkRec = findSdkSessionByInstance(instanceParam);
      const rec = ptyRec || sdkRec;
      // If the record's cwd disagrees with the requested view project (an incoherent
      // ?project=X&instance=Y pair), do not let the record cwd re-scope the view —
      // drop the cwd hint so the legacy fold applies and the bound viewer's replay
      // is not lost on refresh (review P3).
      _viewCwd = rec && rec.cwd && (!viewedProject || projectKeyForCwd(rec.cwd) === viewedProject)
        ? normalizeSessionCwd(rec.cwd) : null;
    } catch (err) { _viewCwd = null; reportSwallowed('events.view-cwd', err); }
  }
  const _viewScopeKey = scopeKeyForProducer(
    { project: viewedProject || null, instance: instanceParam || null, cwd: _viewCwd },
    _projectName || '',
    process.env.CCV_PROJECT_DIR || process.cwd(),
  );
  try {
    const snap = typeof deps.getTaskSnapshot === 'function' ? deps.getTaskSnapshot(_viewScopeKey) : null;
    if (snap) sink.write(`event: task_update\ndata: ${JSON.stringify({ sessionId: snap.sessionId, tasks: snap.tasks, ts: Date.now() })}\n\n`);
  } catch (err) { reportSwallowed('sse.task_update.snapshot', err); }

  // Turn-level loading replay: a page refresh mid-turn restores the spinner in the
  // same connect block (turn-level state is in-memory only, not in the cold load).
  // Per-workspace: the replay reads the VIEWED scope's bucket, so a parallel
  // view restores ITS OWN spinner (previously bound-only — the parallel view
  // simply never showed one).
  try {
    // 按返回值区分（不是按存在性）：getTurnActiveFor 存在但查不到该 scope 的
    // 活跃回合（false/undefined）时，仍回落 legacy 的 bound-only getPtyTurnActive —
    // 否则一个「存在但恒 false」的退化实现会静默消灭整个连接回放。
    const _forScope = typeof deps.getTurnActiveFor === 'function' ? deps.getTurnActiveFor(_viewScopeKey) : undefined;
    const _turnActive = (_forScope !== undefined && _forScope !== null)
      ? _forScope
      : (viewedIsBound && deps.getPtyTurnActive?.());
    if (_turnActive) {
      sink.write(`event: turn_active\ndata: ${JSON.stringify({ active: true, sessionId: null, ts: Date.now() })}\n\n`);
    }
  } catch (err) { reportSwallowed('sse.turn_active.replay', err); }

  // Close cleanup lives in the entry-registered dispose (sink.onClose at the top): it clears
  // the pingTimer and splices the registrable out of deps.clients, covering a disconnect at
  // ANY point (mid-cold-load included — the previous tail-only listener leaked that window).
  return { dispose };
}

// /events route handler — a thin SSE-only shell over serveEventStream. It negotiates the
// wire encoding, adapts the res into the sink contract, and lets the sink's onClose hook
// register dispose on the transport's req/res close/error. The WS-mux path calls
// serveEventStream directly with its own shim (whose onClose fires on stream teardown).
async function events(req, res, parsedUrl, isLocal, deps) {
  // Negotiated Content-Encoding (br|identity). From here on, every byte of this response
  // MUST go through sseWrite — a bare res.write would corrupt the compressed stream.
  sseHead(req, res, 200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  });
  // onClose is set BEFORE serveEventStream runs so the entry-registered hook captures it:
  // serveEventStream calls sink.onClose(dispose) at entry, and we fan dispose out to the
  // req/res lifecycle. (req close may not fire on some abrupt disconnects; res close/error
  // backstop guarantees no ghost res is left in clients — preventing a slow write leak.)
  const sink = {
    registrable: res,
    write: (s) => sseWrite(res, s),
    alive: () => !res.destroyed && res.writable !== false,
    needsDrain: () => needsDrain(res),
    awaitDrain: () => awaitWireDrain(res, deps.SSE_BACKPRESSURE_TIMEOUT_MS),
    onClose: (dispose) => {
      req.on('close', dispose);
      res.on('close', dispose);
      res.on('error', dispose);
    },
  };
  await serveEventStream(sink, paramsFromParsedUrl(parsedUrl), deps);
}

// API endpoint
async function requests(req, res) {
  // 异步流式 JSON 数组输出，不做 reconstruct，发原始条目
  // flush:false —— whole-stream response: the client parses the array only
  // when complete, so per-macrotask flush boundaries would just cost ratio.
  sseHead(req, res, 200, { 'Content-Type': 'application/json' }, { flush: false });
  try {
    sseWrite(res, '[');
    let first = true;
    // No deps bag on this route — read the wire flag from the same env source
    // server.js uses (isWireV3Enabled), keeping serveInFlight wire-consistent.
    await streamRawEntriesAsync(getLiveLogSource({ serveInFlight: isWireV3Enabled(process.env.CCV_WIRE_V3) }), (raw) => {
      if (!first) sseWrite(res, ',');
      sseWrite(res, enrichRawIfNeeded(raw));
      first = false;
    });
    sseWrite(res, ']');
    wireEnd(res);
  } catch (err) {
    // Mid-stream failure (e.g. session dir converted/removed while streaming):
    // without this catch the rejection propagates through the dispatcher and
    // kills the process. Headers are already sent — close the stream cleanly.
    console.error('[api-requests]', err && err.stack || err);
    wireEnd(res);
  }
}

export const eventsRoutes = [
  { method: 'POST', match: 'exact', path: '/api/turn-end-notify', handler: turnEndNotify },
  { method: 'POST', match: 'exact', path: '/api/session-start-notify', handler: sessionStartNotify },
  { method: 'POST', match: 'exact', path: '/api/task-event', handler: taskEventNotify },
  { method: 'GET', match: 'exact', path: '/events', handler: events },
  { method: 'GET', match: 'exact', path: '/api/requests', handler: requests },
];
