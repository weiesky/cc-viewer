import { decodeProjectDir } from './lib/project-dir-header.js';

import { createServer } from 'node:http';
import { Readable, Transform, pipeline } from 'node:stream';
import { readFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { homedir } from 'node:os';
import * as interceptor from './interceptor.js';
import { setupInterceptor } from './interceptor.js';
import { extractApiErrorMessage, formatProxyRequestError } from './lib/proxy/proxy-errors.js';
import { getProxyDispatcher } from './lib/proxy/proxy-env.js';
import { getClaudeConfigDir } from '../findcc.js';
import { isAnthropicApiPath, classifyProxyRole } from './lib/interceptor-core.js';
import { parseAgentId, findHeader } from './lib/v2/agent-id.js';
import { liveSystemPromptEnabled } from './lib/system-prompt-live.js';
import { executeRequest, extractModel, isStreamResponse } from './lib/proxy/proxy-retry.js';
import { buildRecord, appendRecord, dailyFilePath, todayStr, emitProxyStatsUpdate, emitSlowUpstream } from './lib/proxy/proxy-stats.js';
import { reportSwallowed } from './lib/error-report.js';
import { LOG_DIR } from '../findcc.js';

// Setup interceptor to patch fetch
setupInterceptor();
// 官方端点判定注册：本进程的 _defaultConfig 捕获的是出站 URL（可能被当时的 profile 污染），
// 休眠判定的"官方端点"应回答「main=Default 时实际会去哪」——即 settings/env 默认链。
interceptor.setDefaultEndpointResolver(() => getOriginalBaseUrl(null));

// 通知 stats-worker 重扫 proxy 明细（review P2：原实现动态 import('./server.js') 反向触达
// statsWorker 单例——若未来出现 proxy-only 进程，首条请求会因模块加载副作用意外拉起第二个
// viewer。现在方向摆正：server.js（statsWorker 属主）加载时经 proxy-stats.js 的
// setProxyStatsListener 注册回调，本模块只 emit；server 未加载则 emit 为 no-op）。
const _notifyProxyStats = emitProxyStatsUpdate;

// 强制上游返回未压缩响应，取代仅剥 zstd 的旧策略。
// 原因：链路中的网关/代理（典型是本地 MITM 网络代理）可能把上游的压缩 body 原样透传，
// 却把 content-encoding 响应头剥掉。undici 看不到 content-encoding 就不会解压，于是把一坨
// gzip 字节当明文交回；本代理再把它当 SSE 透传给 Claude CLI →
// "API returned an empty or malformed response (HTTP 200)"。
// 让上游直接不压缩，整条链路就没有可被剥离/错配的 content-encoding，从根上消除这类问题。
export function forceIdentityAcceptEncoding(headers) {
  if (!headers) return headers;
  const out = {};
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() !== 'accept-encoding') out[k] = headers[k];
  }
  out['accept-encoding'] = 'identity';
  return out;
}

// 代理会改写请求 body（interceptor 的模型替换 JSON.parse→改 model→JSON.stringify），
// 客户端声明的 content-length 随之失真。透传旧值会触发 undici
// UND_ERR_REQ_CONTENT_LENGTH_MISMATCH → 502 → CLI 静默重试退避（表现为请求卡住）。
// 删除该头，交给 undici 按实际 body 重算（已知长度的 Buffer/string 不会退化为 chunked）。
export function stripContentLengthHeader(headers) {
  if (!headers) return headers;
  const key = Object.keys(headers).find(k => k.toLowerCase() === 'content-length');
  if (!key) return headers;
  const { [key]: _omit, ...rest } = headers;
  return rest;
}

function getBaseUrlFromSettings(settingsPath) {
  try {
    if (existsSync(settingsPath)) {
      const settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
      if (settings.env && settings.env.ANTHROPIC_BASE_URL) {
        return settings.env.ANTHROPIC_BASE_URL;
      }
    }
  } catch (e) {
    // ignore
  }
  return null;
}

function getOriginalBaseUrl(profileOverride) {
  // 热切换 profile 最高优先：UI 里用户选中的 baseURL 直接作为上游目标，
  // 让 log/UI 显示的 URL 与实际去向一致，且避免 settings.json 残留的本地
  // 代理 URL（如 127.0.0.1:xxxx）导致 ccv proxy 自环 404。
  // Via namespace import to pick up watchFile 刷新（ES module live binding）。
  // profileOverride：调用方按角色解析后的有效 profile（undefined = 沿用 main 活跃 profile，
  // null = 该角色显式无 profile → 落到 settings/env 默认链）。
  const ap = profileOverride !== undefined ? profileOverride : interceptor._activeProfile;
  if (ap && ap.baseURL) return ap.baseURL;

  let cwd;
  try { cwd = process.cwd(); } catch { cwd = null; }

  // Check config files in priority order (highest first)
  const configPaths = [];
  if (cwd) {
    configPaths.push(join(cwd, '.claude', 'settings.local.json'));
    configPaths.push(join(cwd, '.claude', 'settings.json'));
  }
  configPaths.push(join(getClaudeConfigDir(), 'settings.json'));

  for (const configPath of configPaths) {
    const url = getBaseUrlFromSettings(configPath);
    if (url) return url;
  }

  // Check env var
  if (process.env.ANTHROPIC_BASE_URL) {
    return process.env.ANTHROPIC_BASE_URL;
  }

  // Default
  return 'https://api.anthropic.com';
}

export function startProxy() {
  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      // Use the patched fetch (which logs to cc-viewer)
      try {
        // Convert incoming headers
        let headers = { ...req.headers };
        delete headers.host; // Let fetch set the host
        headers = forceIdentityAcceptEncoding(headers); // 让上游不压缩，规避网关剥 content-encoding 头导致的 body 错配
        headers = stripContentLengthHeader(headers); // body 会被改写，旧 content-length 必须丢弃

        const buffers = [];
        for await (const chunk of req) {
          buffers.push(chunk);
        }
        const body = Buffer.concat(buffers);

        // 按角色选源：LLM 路径在 body 缓冲后分类（同进程 team 标记 / cc_is_subagent），
        // 解析该角色的有效 profile（含休眠）。roleProfile 三态：
        //   undefined = 未分类（非 LLM 路径 / utility / 无显式角色分配）→ 沿用 main 活跃 profile
        //   null      = 该角色显式无 profile（Default/休眠）→ settings/env 默认链
        //   object    = 该角色自己的 profile → 其 baseURL 作上游
        // utility（count_tokens/heartbeat）按 URL 先行排除（跟随 main，且免解析大 body）；
        // 无显式角色分配时分类结果不影响选路，直接跳过解析（-c checkpoint 可达数十 MB）。
        // 与 interceptor fetch hook 对 trace 请求的改写输入相同、结论一致（URL 幂等，
        // auth 由 hook 注入，model 由重试引擎按同一 profile 替换）。已知窗口：配置在选路后、
        // hook 改写前被热改时两层解析可不一致（单请求自愈，与 main 切换的既有竞态同类；backlog）。
        // req.url 是 origin-form 相对路径，new URL 需补基址，否则锚定判定落空到宽松正则。
        const _reqPath = (() => { try { return new URL(req.url || '/', 'http://x').pathname; } catch { return req.url || ''; } })();
        const _isUtility = /\/messages\/count_tokens$/.test(_reqPath) || /^\/api\/eval\/sdk-/.test(_reqPath);
        // Per-session override: the spawned claude self-reports its instanceKey via
        // x-ccv-instance; a bound session's proxy choice overrides the global one. This
        // must stay consistent with the interceptor fetch hook's per-request rewrite.
        const _instKey = (() => {
          const v = findHeader(headers, 'x-ccv-instance');
          return (typeof v === 'string' && /^ccv-[0-9a-f]+$/.test(v)) ? v : undefined;
        })();
        let roleProfile;
        let _role; // live system 改写的 role 门（仅 main 生效）；未分类 → undefined → main 语义
        const _needClassify = body.length > 0 && isAnthropicApiPath(_reqPath) && !_isUtility;
        // 角色分类在两种情况下都必须做：显式角色分配（选路）或 live system 已启用
        // （否则默认配置下 subagent/teammate 会以 role=undefined 穿过 proxy 侧门被注入主 system）。
        if (_needClassify && (interceptor.hasExplicitRoleAssignments(_instKey) || liveSystemPromptEnabled())) {
          let parsedBody = null;
          try { parsedBody = JSON.parse(body.toString('utf8')); } catch { /* 非 JSON body → 保持 main 语义 */ }
          if (parsedBody && typeof parsedBody === 'object') {
            try {
              // Header 硬判据优先（与 interceptor fetch hook 同构，review P0）：
              // x-claude-code-agent-id 是 SDK 命名队友（name@…）/ 匿名子代理（hex）
              // 的判别信号，不依赖 system 文本 —— body 正则对「SDK 身份行 + 无
              // billing 标记」的形态失效，会把 header-only 子代理误判 'main' 而注入
              // 主 persona。named→teammate、anon→subagent，覆盖 body 分类。
              // Header hard-signal first (mirrors the interceptor fetch hook): the
              // agent-id header marks sub-agent streams without relying on body markers.
              const _agent = parseAgentId(findHeader(req.headers, 'x-claude-code-agent-id'));
              _role = _agent
                ? (_agent.named ? 'teammate' : 'subagent')
                : classifyProxyRole(parsedBody, {});
              if (interceptor.hasExplicitRoleAssignments(_instKey)) {
                roleProfile = interceptor.getEffectiveRoleProfile(_role, _instKey);
              }
            } catch (err) { reportSwallowed('proxy.role-classify', err); }
          }
        }
        const originalBaseUrl = getOriginalBaseUrl(roleProfile !== undefined ? roleProfile : interceptor.getEffectiveMainProfile(_instKey));

        const fetchOptions = {
          method: req.method,
          headers: headers,
        };

        // 走用户的网络代理：Node 内置全局 fetch 既不读 http_proxy/https_proxy，也看不到
        // userland undici 的 setGlobalDispatcher，必须把代理 dispatcher 显式传进来，否则
        // 上游请求会绕过代理直连 api.anthropic.com（详见 lib/proxy-env.js 注释）。
        const proxyDispatcher = getProxyDispatcher();

        // 拼接完整 URL，保留 originalBaseUrl 中的路径前缀
        const cleanBase = originalBaseUrl.endsWith('/') ? originalBaseUrl.slice(0, -1) : originalBaseUrl;
        const cleanReq = req.url.startsWith('/') ? req.url.slice(1) : req.url;
        const fullUrl = `${cleanBase}/${cleanReq}`;

        // 大模型 API 请求（/v1/messages 等）走重试引擎：serial/race/stagger 重试 + 明细统计。
        // 重试引擎内部用 x-cc-viewer-trace 头让 interceptor 记录每次重试尝试到会话日志（网络视图数据源），
        // 模型替换由重试引擎用 resolveProfileModel 纯函数完成（interceptor 对 trace 请求会再跑一次，幂等 no-op）。
        // 非大模型 API 请求走原逻辑（同样用 x-cc-viewer-trace 让 interceptor 记录，但不经重试引擎）。
        if (isAnthropicApiPath(fullUrl)) {
          await handleLlmApiRequest(req, res, fullUrl, fetchOptions, body, proxyDispatcher, roleProfile, { role: _role, isUtility: _isUtility, instanceKey: _instKey });
          return;
        }

        // ── 非大模型 API：原逻辑（透传，interceptor 记录）──
        fetchOptions.headers['x-cc-viewer-trace'] = 'true';

        if (body.length > 0) {
          fetchOptions.body = body;
        }
        if (proxyDispatcher) {
          fetchOptions.dispatcher = proxyDispatcher;
        }

        const response = await fetch(fullUrl, fetchOptions);

        // fetch 自动解压，需移除编码相关 header 避免客户端重复解压
        const responseHeaders = {};
        for (const [key, value] of response.headers.entries()) {
          // Skip Content-Encoding and Transfer-Encoding to let Node/Client handle it
          if (key.toLowerCase() !== 'content-encoding' && key.toLowerCase() !== 'transfer-encoding' && key.toLowerCase() !== 'content-length') {
            responseHeaders[key] = value;
          }
        }

        // 如果是错误响应，尝试解析并打印具体的错误信息
        if (!response.ok) {
          try {
            const errorText = await response.text();
            if (process.env.CCV_DEBUG) {
              console.error(`[CC-Viewer Proxy] ${extractApiErrorMessage(response.status, errorText)}`);
            }

            res.writeHead(response.status, responseHeaders);
            res.end(errorText);
            return;
          } catch (err) {
            // 读取 body 失败，回退到流式处理
            if (process.env.CCV_DEBUG) {
              console.error('[CC-Viewer Proxy] Failed to read error body:', err);
            }
          }
        }

        res.writeHead(response.status, responseHeaders);

        if (response.body) {
          // @ts-ignore
          const nodeStream = Readable.fromWeb(response.body);
          // 持久 error handler 兜底：防止 pipeline 清理后延迟到达的 error 事件导致进程崩溃
          nodeStream.on('error', () => {});
          // pipeline handles stream errors; without this, unhandled 'error' events crash the process.
          pipeline(nodeStream, res, (err) => {
            if (err && process.env.CCV_DEBUG) {
              console.error('[CC-Viewer Proxy] Stream pipeline error:', err.message);
            }
          });
        } else {
          res.end();
        }
      } catch (err) {
        // Log proxy errors only when debugging
        if (process.env.CCV_DEBUG) {
          console.error('[CC-Viewer Proxy] Error:', err);
        }

        res.statusCode = 502;
        res.end('Proxy Error');
      }
    });

    // Start on random port. Resolve with the port (existing callers destructure a
    // number). Expose the server on the test seam so tests can close it and let
    // node:test's event loop exit (proxy-slow-upstream.test.js hung on the open
    // handle); production callers ignore it.
    __testing.lastServer = server;
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(address.port);
    });

    server.on('error', (err) => {
      reject(err);
    });
  });
}

// A non-utility LLM request that has been waiting this long for ANY upstream
// response (headers not yet arrived) is, from the user's seat, indistinguishable
// from a hang — yet both retry layers are legitimately idle (CLI's own retry only
// counts a settled failure; the proxy's retry engine only re-fires on a settled
// response/status). Emit ONE advisory frame per request so the UI can say "still
// waiting on the model" instead of a bare spinner. 30s ≈ long enough to ignore
// normal slow first-token, short enough to beat the user's give-up threshold.
const SLOW_UPSTREAM_MS = 30 * 1000;

// Monotonic id so concurrent slow requests each get a distinct toast and a
// resolved frame only clears its own (review P2-1: a single constant key made
// parallel subagent requests clobber each other and the first resolve dismissed
// all). Passed through both the slow and the resolved frame.
let _slowReqSeq = 0;

// Test seam: lets tests shrink the threshold and observe emits without standing
// up a real 30s wait or a network upstream. Production defaults are unchanged.
export const __testing = {
  slowUpstreamMs: SLOW_UPSTREAM_MS,
  emit: emitSlowUpstream,
  lastServer: null, // set by startProxy so tests can close the listener
};

// ── 大模型 API 请求处理：重试引擎 + 明细统计 ──────────────────────
// mode=off 时仍写 1 条明细（attempts=1）以支撑可用率统计；完全禁用统计用 CCV_PROXY_STATS=off。
// 重试配置由 interceptor._retryConfigState 提供（live binding，watchFile 热刷新），
// 每请求取最新值，UI 改 retry-config.json 后下一个请求即生效，无需重启。
const _retryConfigGetter = () => interceptor._retryConfigState;

async function handleLlmApiRequest(req, res, fullUrl, fetchOptions, body, proxyDispatcher, roleProfile, liveCtx = {}) {
  const statsEnabled = process.env.CCV_PROXY_STATS !== 'off';
  const retryConfig = _retryConfigGetter(); // live binding：每请求取最新重试配置
  // 角色解析后的有效 profile（上游/模型替换/统计归属）。undefined = 未分类 → 沿用 main 活跃 profile
  // （会话有绑定时为该会话的 main，否则为全局 _activeProfile）。
  const profile = roleProfile !== undefined ? roleProfile : (interceptor.getEffectiveMainProfile(liveCtx.instanceKey) || null);

  // 清理可能的 trace 头（singleFetch 会重新加，避免旧值干扰）；interceptor 会正常记录请求
  // 同时清理 hop-by-hop / 传输编码头：body 已被 buffer 成完整 Buffer，
  // 残留的 transfer-encoding:chunked / content-length 会让 undici 拒绝（invalid transfer-encoding header）
  const retryFetchOptions = {
    method: fetchOptions.method,
    headers: { ...fetchOptions.headers },
  };
  delete retryFetchOptions.headers['x-cc-viewer-trace'];
  delete retryFetchOptions.headers['transfer-encoding'];
  delete retryFetchOptions.headers['Transfer-Encoding'];
  delete retryFetchOptions.headers['connection'];
  delete retryFetchOptions.headers['Connection'];
  delete retryFetchOptions.headers['content-length'];
  delete retryFetchOptions.headers['Content-Length'];
  if (body.length > 0) {
    retryFetchOptions.body = body;
  }

  // Model name for the stats detail record (extracted from the request body)
  const model = extractModel(body);

  // Client-disconnect propagation: without this, a client that gave up leaves
  // the retry loop hammering (and billing) the upstream for up to
  // maxRetryDurationMs. res 'close' before the response is finished means the
  // client is gone → abort every in-flight/queued attempt via the engine.
  const clientAbort = new AbortController();
  let settleSlowUpstream = () => {};
  res.on('close', () => {
    // close also follows an error response ended by the outer catch. Always settle
    // the advisory; only an unfinished response needs to abort upstream work.
    settleSlowUpstream();
    if (!res.writableEnded) {
      try { clientAbort.abort(); } catch { /* best effort */ }
    }
  });

  // Slow-upstream advisory: fires once if the request is STILL waiting for the
  // upstream's first response byte past SLOW_UPSTREAM_MS. Utility probes
  // (count_tokens / sdk heartbeat) are exempt — they are invisible to the user
  // and firing on them would toast on background traffic. The emit is a no-op
  // unless server.js registered a listener (SDK mode), so PTY/proxy-only
  // processes pay nothing.
  //
  // Scope comes from the request's own self-report headers
  // (x-ccv-project-dir / x-ccv-instance, injected per SDK session / PTY spawn),
  // NOT the process-wide interceptor._projectName — the latter is rebound on
  // every workspace switch, so under concurrent workspaces it would attribute a
  // background workspace's slow request to whichever workspace bound last.
  const slowStartTime = Date.now();
  let slowTimer = null;
  let slowFired = false;
  let slowCwd = '';
  let slowInstance = '';
  let slowReqId = null;
  if (liveCtx.isUtility !== true) {
    slowCwd = decodeProjectDir(findHeader(fetchOptions.headers, 'x-ccv-project-dir')) || '';
    slowInstance = findHeader(fetchOptions.headers, 'x-ccv-instance') || '';
    slowReqId = `sq-${++_slowReqSeq}`;
    slowTimer = setTimeout(() => {
      slowFired = true;
      __testing.emit({
        type: 'slow',
        requestId: slowReqId,
        cwd: slowCwd,
        instanceKey: slowInstance,
        waitingMs: Date.now() - slowStartTime,
        model,
      });
    }, __testing.slowUpstreamMs);
    if (slowTimer.unref) slowTimer.unref();
  }
  const clearSlowTimer = () => { if (slowTimer) { clearTimeout(slowTimer); slowTimer = null; } };
  let slowResolved = false;
  settleSlowUpstream = () => {
    if (slowResolved) return;
    slowResolved = true;
    clearSlowTimer();
    if (slowFired) {
      __testing.emit({ type: 'resolved', requestId: slowReqId, cwd: slowCwd, instanceKey: slowInstance });
    }
  };
  clientAbort.signal.addEventListener('abort', settleSlowUpstream, { once: true });
  // The timer measures time-to-HEADERS (fetch resolves at headers). Keep it armed
  // until the first BODY chunk so a headers-fast-then-stalled stream still counts
  // as slow (review P1-2). markFirstByte is the real settle point: it disarms the
  // timer AND emits resolved; the finally below is only an error-path backstop
  // (executeRequest resolves at headers, so clearing there would defeat this).
  let slowFirstByteSeen = false;
  const markFirstByte = () => {
    if (slowFirstByteSeen) return;
    slowFirstByteSeen = true;
    settleSlowUpstream();
  };

  // 执行带重试的请求
  let result;
  try {
    result = await executeRequest({
      url: fullUrl,
      fetchOptions: retryFetchOptions,
      retryConfig,
      ctx: {
        dispatcher: proxyDispatcher,
        profile,
        signal: clientAbort.signal,
        // live system 改写上下文（system-prompt-live.js）：role 门 + 项目键。
        role: liveCtx.role,
        isUtility: liveCtx.isUtility === true,
        projectKey: interceptor._projectName || '',
      },
    });
  } finally {
    // Error-path backstop ONLY: executeRequest resolved at headers, so a success
    // path must NOT clear here — the timer stays armed until the first body chunk
    // (markFirstByte). Clear+resolve only when no usable response came back
    // (network error / aborted / no response object) so the advisory never leaks.
    if (slowFirstByteSeen || !result || !result.response) {
      settleSlowUpstream();
    }
  }

  const { response, attempts, retryCodes, durationMs, finalStatus, succeeded, upstreamStatus } = result;

  // Client already gone: nothing to write; the engine has aborted upstream work.
  if (clientAbort.signal.aborted || res.writableEnded) {
    return;
  }

  // 注入 X-Forward-Attempts 头（告知客户端本次重试了几次，与 llm-retry-proxy 一致）
  const responseHeaders = {};
  if (response.headers && typeof response.headers.entries === 'function') {
    for (const [key, value] of response.headers.entries()) {
      if (key.toLowerCase() !== 'content-encoding' && key.toLowerCase() !== 'transfer-encoding' && key.toLowerCase() !== 'content-length') {
        responseHeaders[key] = value;
      }
    }
  }
  responseHeaders['x-forward-attempts'] = String(attempts);

  // 写代理重试明细（主线程写，之后通知 stats-worker 重扫聚合）
  if (statsEnabled && interceptor._projectName) {
    try {
      const projectDir = join(LOG_DIR, interceptor._projectName);
      const filePath = dailyFilePath(projectDir, todayStr());
      const record = buildRecord({
        method: req.method,
        path: req.url,
        model,
        profileId: profile?.id || 'default',
        profileName: profile?.name || 'Default',
        // Review P2 fix: upstreamStatus was hard-wired to finalStatus, killing
        // the dual-status distinction (race/stagger fallbacks can differ).
        upstreamStatus: upstreamStatus ?? finalStatus,
        finalStatus,
        attempts,
        durationMs,
        succeeded,
        retryCodes,
      });
      appendRecord(filePath, record);
      // 通知 stats-worker 重扫该 proxy 明细文件（缓存 dynamic import，非每请求新建）
      const fileName = basename(filePath);
      _notifyProxyStats(fileName);
    } catch (err) {
      if (process.env.CCV_DEBUG) {
        console.error('[CC-Viewer Proxy] Failed to write proxy stats:', err.message);
      }
    }
  }

  // 网络异常（finalStatus=0）或竞速全失败：返回 502 + Proxy Error，与原 catch 分支一致
  if (finalStatus === 0) {
    markFirstByte(); // settle the advisory on a hard network failure
    res.writeHead(502, { 'x-forward-attempts': String(attempts) });
    res.end('Proxy Error');
    return;
  }

  // 响应客户端
  res.writeHead(finalStatus, responseHeaders);

  if (response.body) {
    // @ts-ignore
    const nodeStream = Readable.fromWeb(response.body);
    // First body chunk → the wait is over. Also settle if the body errors or
    // closes before any byte (client abort / stalled-then-closed stream), so the
    // advisory never leaks past a terminal stream state.
    nodeStream.on('error', markFirstByte);
    nodeStream.once('data', markFirstByte);
    nodeStream.once('close', markFirstByte);
    const streamIdleMs = retryConfig && retryConfig.mode === 'off'
      ? (retryConfig.streamIdleTimeoutMs ?? 0)
      : 0;
    // Only gate SSE (streaming) responses: a non-stream body legitimately arrives as one
    // whole payload after a long upstream think, and must not be truncated mid-wait.
    if (streamIdleMs > 0 && isStreamResponse(response)) {
      // Off-mode-only idle watchdog: retry modes already attach the equivalent
      // guard on the Web-stream side upstream (applyStreamIdleWatchdog). That
      // variant cannot run for off mode — its pipeThrough races the
      // interceptor's getReader() body reconstruction (spurious `fetch failed`).
      // This Node-side Transform sits after Readable.fromWeb, so it is immune
      // to that race. The timer arms at construction, BEFORE the first chunk,
      // so a stream that never sends its first byte is still bounded.
      let watchdog = null;
      let idleTimer = null;
      const disarmIdle = () => {
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
      };
      const armIdle = () => {
        disarmIdle();
        idleTimer = setTimeout(() => {
          idleTimer = null;
          // Log unconditionally: a destroyed stream surfaces downstream as an unexplained
          // `fetch failed`; without this line there is no way to attribute it.
          console.warn(`[CC-Viewer Proxy] off-mode stream idle timeout (${streamIdleMs}ms) — destroying upstream stream`);
          watchdog.destroy(new Error(`proxy stream idle timeout (${streamIdleMs}ms)`));
        }, streamIdleMs);
        if (typeof idleTimer.unref === 'function') idleTimer.unref();
      };
      watchdog = new Transform({
        transform(chunk, _enc, cb) { armIdle(); cb(null, chunk); },
        flush(cb) { disarmIdle(); cb(); },
        destroy(err, cb) { disarmIdle(); cb(err); },
      });
      armIdle();
      pipeline(nodeStream, watchdog, res, (err) => {
        if (err && process.env.CCV_DEBUG) {
          console.error('[CC-Viewer Proxy] Stream pipeline error:', err.message);
        }
      });
    } else {
      pipeline(nodeStream, res, (err) => {
        if (err && process.env.CCV_DEBUG) {
          console.error('[CC-Viewer Proxy] Stream pipeline error:', err.message);
        }
      });
    }
  } else if (response.text) {
    // 竞速失败兜底 response：用 text() 取 body —— a fully-read non-stream body
    // means the wait is over.
    const text = await response.text();
    markFirstByte();
    res.end(text);
  } else {
    markFirstByte(); // no body at all — settle the advisory
    res.end();
  }
}
