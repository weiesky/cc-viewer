// IM 进程管理（父进程侧）—— 由主交互式 ccv 调用，负责把每个启用的 IM 作为 detached 常驻
// 子进程拉起 / 停止 / 查询状态 / 启动时 reconcile。worker 自身（cli.js runImSdkMode / `--im-sdk`，
// bare `--im` is its alias) holds im.lock; this module only reads the lock + probes liveness + spawn/kill.
//
// Design: detached + unref (worker stays online after the main ccv closes); stop kills the process
// group to clean up the worker's grandchild processes; env is an ALLOWLIST — inherit only OS
// basics/locale (+ re-added CCV_LOG_DIR / CLAUDE_CONFIG_DIR), never provider keys / PI_* / CCV_*.
// A resident supervisor ticks every 30s while this main process is up: it restarts workers that
// are dead (crashed — e.g. the dingtalk-stream heartbeat crash), hung (pid alive but probe
// failing), or self-reporting an exhausted bridge self-heal budget (restartRecommended).
import { spawn as nodeSpawn, execSync } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { openSync, closeSync, mkdirSync, writeFileSync, unlinkSync, statSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listPlatforms } from './im-config.js';
import {
  imDir, readImLock, clearImLock, isPidAlive, getImLiveness, defaultProbe,
} from './im-lock.js';
import { reportSwallowed } from '../error-report.js';

// ── In-memory runtime start state (per platform) ──
// The IM start state is intentionally NOT persisted in preferences.json: it follows the main ccv
// process (a runtime decision, not a stored preference), so a second terminal launching ccv cannot
// respawn an IM the user stopped elsewhere. The map is the local source of truth for "did THIS
// process start it"; getImProcessStatus() additionally ADOPTS any detached worker that is already
// alive (adopt-but-don't-spawn) so status stays truthful across a main-process restart.
//
// origin: 'spawned' = this process started it (owns its lifecycle — may restart and may stop it on
// teardown); 'adopted' = merely observed alive (a detached survivor owned by another/previous
// process — this process must supervise it but must NOT kill it on its own teardown). Supervision
// and teardown are gated on this origin so (a) a status READ that observes a dead worker never
// strips supervision (P1 supervisor-defeat), and (b) tearing down one instance never SIGTERMs a
// shared adopted worker nor writes the user-stop tombstone on its behalf (P1 adopted-teardown).
const runtimeRunning = new Map(); // platformId → { origin: 'spawned' | 'adopted' }

/** Mark a platform's runtime start state (called on successful spawn/stop). */
export function markImRunning(id, running, origin = 'spawned') {
  if (running) runtimeRunning.set(id, { origin });
  else runtimeRunning.delete(id);
}
/** Whether this main process currently considers the IM started (spawned or adopted). */
export function isImRunning(id) {
  return runtimeRunning.has(id);
}
/** Whether this process should SUPERVISE the id (spawned or adopted — both get restarts). */
function isSupervisedIm(id) {
  return runtimeRunning.has(id);
}
/** Whether this process SPAWNED the id (only those are stopped on this process's teardown). */
function isSpawnedIm(id) {
  return runtimeRunning.get(id)?.origin === 'spawned';
}
/** Test seam: clear all runtime start state. */
export function __resetImRuntimeForTests() { runtimeRunning.clear(); }

const CLI_JS = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'cli.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 解析真实 node 二进制（Electron 下 process.execPath 是 Electron，需要 `which node`）。 */
export function resolveNodeBinary() {
  if (!process.versions.electron) return process.execPath;
  try {
    const out = execSync(process.platform === 'win32' ? 'where node' : 'which node', { encoding: 'utf-8', windowsHide: true });
    const p = process.platform === 'win32' ? out.split('\n')[0].trim() : out.trim();
    if (p) return p;
  } catch { /* fall through */ }
  return process.platform === 'win32' ? 'node' : '/usr/local/bin/node';
}

// IM worker child env is an ALLOWLIST, not "inherit-all + prefix-strip" (item A): the worker
// authenticates via vault → loopback proxy → placeholder models.json, so it does not need
// ANTHROPIC_*/OPENAI_*/GEMINI_*/GOOGLE_*/DEEPSEEK_* or any other provider key, nor inherited PI_*
// (it re-injects PI_TELEMETRY/PI_OFFLINE itself at boot), nor proxy credentials. Pi's shell tools hand
// the worker's whole env to the agent (`env` / `echo $KEY`), so any inherited secret is readable —
// an allowlist removes that class of leak at the root. Mirrors CHILD_ENV_ALLOWLIST in
// plugin-service-manager.js.
const IM_CHILD_ENV_ALLOWLIST = new Set([
  'PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'SYSTEMROOT', 'COMSPEC', 'PATHEXT', 'TERM', 'SHELL', 'USER', 'LOGNAME', 'HOSTNAME',
  // Windows user-profile dirs: Node's os.homedir() throws without USERPROFILE; runtimes write caches
  // under APPDATA/LOCALAPPDATA.
  'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA',
  'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
]);

/**
 * Build the worker child env (allowlist).
 * - Inherit only allowlisted OS basics + every `LC_` locale var; no provider keys / PI_* / proxies.
 * - Re-add CCV_LOG_DIR and CLAUDE_CONFIG_DIR when the parent set them: both locate LOG_DIR in
 *   findcc.js, so without them a redirected parent data root would diverge from the worker's (they
 *   would use a different im.lock / preferences / vault).
 * - Then write the worker-specific CCV_IM_PLATFORM / START_PORT / MAX_PORT / HOST / IM_DENY.
 */
export function buildChildEnv(id, base = process.env) {
  const env = {};
  for (const [k, v] of Object.entries(base)) {
    const upper = k.toUpperCase();
    if (IM_CHILD_ENV_ALLOWLIST.has(upper) || upper.startsWith('LC_')) env[k] = v;
  }
  if (base.CCV_LOG_DIR) env.CCV_LOG_DIR = base.CCV_LOG_DIR;
  if (base.CLAUDE_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = base.CLAUDE_CONFIG_DIR;
  env.CCV_IM_PLATFORM = id;
  env.CCV_START_PORT = '7050';
  env.CCV_MAX_PORT = '7099';
  env.CCV_HOST = '127.0.0.1';
  env.CCV_IM_DENY = '1';
  return env;
}

/**
 * 以 detached 子进程拉起一个 IM worker：`node cli.js --im-sdk <id> --no-open`，cwd=IM_<id>/。
 * (SDK worker is the default form; cli.js maps a bare `--im` to SDK as well.)
 * @param {string} id
 * @param {{ spawnImpl?: Function }} [opts] 测试可注入 spawnImpl
 * @returns {{ pid:number|undefined, dir:string, outLog:string }}
 */
export function spawnImProcess(id, opts = {}) {
  // ████████ 测试隔离铁闸 L4 —— 绝对不可移除(2026-06-06 数据事故防再犯)████████
  // 单元测试【绝不允许】拉起真实 detached IM worker:
  //  1) detached worker 脱离测试生命周期常驻(PPID=1),测试结束后仍在运行;
  //  2) buildChildEnv 按设计剥离 CCV_*,worker 子链最终把真实 ~/.claude/cc-viewer 当 LOG_DIR;
  //  3) 测试与用户真实 worker 在锁/端口(7050-7099)/配置上互相干扰——
  //     2026-06-06 该链条曾三次把用户 40GB 历史日志整树删除。
  // 注入 spawnImpl 的纯单测(假 spawn)不受影响;确需真实 spawn 的集成测试必须显式
  // CCV_TEST_ALLOW_IM_SPAWN=1 并自行负责完全隔离(私有 CCV_LOG_DIR + 私有端口窗)。
  if (process.env.NODE_TEST_CONTEXT && !opts.spawnImpl && process.env.CCV_TEST_ALLOW_IM_SPAWN !== '1') {
    const dir = imDir(id);
    console.warn(`[im-process-manager] 测试环境拒绝真实 spawn IM worker '${id}'(L4 铁闸;如确需请设 CCV_TEST_ALLOW_IM_SPAWN=1)`);
    return { pid: undefined, dir, outLog: join(dir, 'process.out.log'), blockedByTestGuard: true };
  }
  // ████████████████████████████████████████████████████████████████████████
  const spawnImpl = opts.spawnImpl || nodeSpawn;
  const dir = imDir(id);
  mkdirSync(dir, { recursive: true });
  const outLog = join(dir, 'process.out.log');

  let stdio = 'ignore';
  let fd = null;
  try {
    fd = openSync(outLog, 'a');
    stdio = ['ignore', fd, fd];
  } catch { /* 无法开日志文件时退化为 ignore */ }

  const child = spawnImpl(resolveNodeBinary(), [CLI_JS, '--im-sdk', id, '--no-open'], {
    cwd: dir,
    env: buildChildEnv(id),
    stdio,
    detached: true,        // 自成进程组 leader → 停止时可整组杀，清理孙进程
    windowsHide: true,
  });
  try { child.unref?.(); } catch { /* noop */ }
  if (fd !== null) { try { closeSync(fd); } catch { /* 子进程已 dup */ } }
  markImRunning(id, true); // in-memory runtime start state (follows this main process)
  return { pid: child?.pid, dir, outLog };
}

/** 默认进程组杀（worker 是 detached group leader）；失败回退单进程。 */
function defaultKill(pid, signal) {
  try { process.kill(-pid, signal); return; } catch { /* not a group leader / windows */ }
  try { process.kill(pid, signal); } catch { /* already gone */ }
}

/**
 * 停止一个 IM worker：SIGTERM（worker cleanup 断适配器 + 释放锁）→ 轮询锁释放/进程死 →
 * 超时 SIGKILL 进程组 → 清锁。
 * @param {string} id
 * @param {{ killImpl?:Function, isAlive?:Function, timeoutMs?:number, pollIntervalMs?:number }} [opts]
 */
export async function stopImProcess(id, opts = {}) {
  const kill = opts.killImpl || defaultKill;
  const isAlive = opts.isAlive || isPidAlive;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const pollMs = opts.pollIntervalMs ?? 200;

  const lock = readImLock(id);
  if (!lock || !lock.pid || !isAlive(lock.pid)) {
    clearImLock(id);
    markImRunning(id, false);
    return { stopped: true, alreadyDead: true };
  }

  kill(lock.pid, 'SIGTERM');

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(pollMs);
    const l = readImLock(id);
    if (!l || l.pid !== lock.pid) { markImRunning(id, false); return { stopped: true }; }   // worker 干净退出已释放锁
    if (!isAlive(lock.pid)) { clearImLock(id); markImRunning(id, false); return { stopped: true }; }
  }
  kill(lock.pid, 'SIGKILL');
  await sleep(pollMs);
  clearImLock(id);
  markImRunning(id, false);
  return { stopped: true, forced: true };
}

/**
 * 查询某 IM 的进程状态（供 header chip / 路由）。
 * @returns {Promise<{state:string, running:boolean, connected:boolean, connectionState:string, lastError:string|null, restartRecommended:boolean, pid:number|null, port:number|null, startedAt:string|null}>}
 */
export async function getImProcessStatus(id, opts = {}) {
  const live = await getImLiveness(id, opts);
  // Adopt-but-don't-spawn: a detached worker that is alive (e.g. survived a main restart) is still
  // processing messages, so surface it as running. This keeps status truthful without persisting
  // any start state.
  // A READ must never strip supervision: a dead worker stays managed (origin preserved) so the
  // supervisor can still restart it — the 5s UI status poll must not defeat the supervisor.
  if (live.state !== 'dead') {
    if (!runtimeRunning.has(id)) markImRunning(id, true, 'adopted'); // adopt only if not already tracked
  }
  return {
    state: live.state,
    running: live.state === 'ready' || live.state === 'booting' || live.state === 'hung',
    connected: live.state === 'ready' && !!live.connected,
    // Tri-state IM link status from the worker's own report; a non-ready process cannot be
    // connected or reconnecting, so it reads as disconnected.
    connectionState: live.state === 'ready'
      ? (live.connectionState || (live.connected ? 'connected' : 'disconnected'))
      : 'disconnected',
    lastError: live.lastError ?? null,
    // Worker's bridge self-heal budget is spent — a supervisor restart is pending/needed.
    restartRecommended: live.state === 'ready' && !!live.restartRecommended,
    pid: live.lock?.pid ?? null,
    port: live.lock?.port ?? null,
    startedAt: live.lock?.startedAt ?? null,
  };
}

/**
 * Main → worker forward for POST /api/im/:id/inject (the in-process bridge — target, queue,
 * activeInjection — only exists in the worker). Loopback-only target (im.lock port), no fetch()
 * hook involvement, bounded timeout, never throws: returns { ok, status, body } for the route
 * to relay. Mirrors defaultProbe's bare-loopback trust model (the worker route is isLocal).
 */
export function forwardImInject(id, port, payload, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 5000;
  const doRequest = opts.requestImpl || httpRequest;
  return new Promise((resolveP) => {
    let settled = false;
    const finish = (v) => { if (!settled) { settled = true; resolveP(v); } };
    const unreachable = () => finish({ ok: false, status: 502, body: { ok: false, error: 'worker_unreachable' } });
    try {
      const data = JSON.stringify(payload || {});
      const req = doRequest({
        hostname: '127.0.0.1', port, path: `/api/im/${encodeURIComponent(id)}/inject`, method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
        timeout: timeoutMs,
      }, (res) => {
        let raw = '';
        res.setEncoding('utf-8');
        res.on('data', (c) => {
          raw += c;
          if (raw.length > 1_000_000) {
            // Oversized response: settle BEFORE destroying — req.destroy() alone emits only
            // 'close' (no 'end'/'error'/'timeout'), which would otherwise hang the route forever.
            finish({ ok: false, status: 502, body: { ok: false, error: 'worker_bad_response' } });
            try { req.destroy(); } catch { /* noop */ }
          }
        });
        res.on('end', () => {
          let body = null;
          try { body = raw ? JSON.parse(raw) : null; } catch { /* non-JSON → null */ }
          const parsed = !!(body && typeof body === 'object');
          // A 200 with a non-JSON body is NOT ok — surface it as a bad worker response.
          finish({ ok: res.statusCode === 200 && parsed, status: parsed ? (res.statusCode || 502) : 502, body: parsed ? body : { ok: false, error: 'worker_bad_response' } });
        });
        // A premature close (worker crash / supervisor SIGTERM mid-inject) must not hang the route.
        res.on('close', unreachable);
        res.on('error', unreachable);
      });
      req.on('error', unreachable);
      req.on('timeout', () => { try { req.destroy(); } catch { /* noop */ } finish({ ok: false, status: 504, body: { ok: false, error: 'worker_timeout' } }); });
      req.end(data);
    } catch { unreachable(); }
  });
}

/**
 * Startup ADOPTION (formerly reconcile). The start state is in-memory, not persisted, so the main
 * process must NOT auto-spawn IM workers on boot. It only ADOPTS workers that are already alive
 * (e.g. detached survivors of a previous main process) into the runtime state, so status is
 * truthful. Never spawns. Idempotent.
 * @returns {Promise<string[]>} platform ids adopted as running (already alive)
 */
export async function reconcileImProcesses(opts = {}) {
  const adopted = [];
  for (const id of listPlatforms()) {
    const live = await getImLiveness(id, opts);
    if (live.state !== 'dead') { markImRunning(id, true, 'adopted'); adopted.push(id); }
    else markImRunning(id, false);
  }
  return adopted;
}

export { defaultProbe };

// ─── user stop intent (cross-process, fs-backed) ───
// A worker is supervised by whatever main process currently considers it managed; a user's Stop
// must survive every other process's in-memory adoption. The tombstone lives next to im.lock, is
// written synchronously on explicit stop, and is cleared only by an explicit start/restart.
function stopMarkerPath(id) { return join(imDir(id), 'im.stopped'); }

/** Mark the platform as user-stopped (idempotent). */
export function markImStopped(id) {
  try {
    mkdirSync(imDir(id), { recursive: true });
    writeFileSync(stopMarkerPath(id), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  } catch (e) { reportSwallowed('im-process.stop-marker', e); }
  markImRunning(id, false);
}

/** Clear the user-stop intent (explicit start/restart only). */
export function clearImStopped(id) {
  try { unlinkSync(stopMarkerPath(id)); } catch { /* absent */ }
}

/** Whether the platform is under an explicit user-stop intent (persists until cleared). */
export function isImStopped(id) {
  try { statSync(stopMarkerPath(id)); return true; } catch { return false; }
}

// ─── per-id lifecycle op serialization ───
// EVERY lifecycle entry point (restart / stop / start / supervised restart) funnels through the
// per-id promise chain so a kill can never interleave with someone else's spawn.
// opInFlight counts QUEUED + RUNNING ops, so the supervisor also yields while a user op is
// merely queued; prev.catch(() => {}) only shields the chain, the caller's promise still rejects.
const opChains = new Map();   // platformId → tail promise
const opInFlight = new Map(); // platformId → in-flight op count

function serializeOp(id, fn) {
  const prev = opChains.get(id) || Promise.resolve();
  opInFlight.set(id, (opInFlight.get(id) || 0) + 1);
  const next = prev.catch(() => {}).then(fn);
  opChains.set(id, next);
  const done = () => {
    const n = (opInFlight.get(id) || 1) - 1;
    if (n <= 0) opInFlight.delete(id); else opInFlight.set(id, n);
    if (opChains.get(id) === next) opChains.delete(id);
  };
  next.then(done, done);
  return next;
}

/** Whether a lifecycle op (restart / stop / start / supervised restart) is in flight for the id. */
export function isImOpInFlight(id) { return opInFlight.has(id); }

/** Ids this process currently considers started (spawned or adopted). */
export function listRunningImPlatforms() { return [...runtimeRunning.keys()]; }

/** stop + spawn as one serialized op — the restart entry point (routes + supervisor). */
export function restartImProcess(id, opts = {}) {
  return serializeOp(id, async () => {
    clearImStopped(id);
    await stopImProcess(id, opts);
    return spawnImProcess(id, { spawnImpl: opts.spawnImpl });
  });
}

/** Serialized explicit stop — writes the cross-process stop tombstone first. */
export function stopImProcessOp(id, opts = {}) {
  return serializeOp(id, async () => {
    markImStopped(id);
    return stopImProcess(id, opts);
  });
}

/** Serialized explicit start — clears the tombstone, then spawns. */
export function startImProcessOp(id, opts = {}) {
  return serializeOp(id, async () => {
    clearImStopped(id);
    return spawnImProcess(id, { spawnImpl: opts.spawnImpl });
  });
}

/**
 * Stop every worker this process SPAWNED (origin 'spawned'). Used on main-process teardown.
 * Adopted workers (detached survivors owned by another/previous process) are left running —
 * killing them on THIS process's exit would take down the shared bot for the surviving
 * instances and wrongly stamp the user-stop tombstone (P1 adopted-teardown). Each stop is
 * serialized and best-effort; failures are reported, not thrown. No tombstone is written on
 * teardown (tombstone = explicit user stop only).
 */
export async function stopAllImProcesses(opts = {}) {
  const ids = [...runtimeRunning.keys()].filter((id) => isSpawnedIm(id));
  await Promise.allSettled(ids.map((id) => serializeOp(id, () => stopImProcess(id, opts))));
}

// ─── resident supervisor ───
// The worker cannot restart itself (nothing guarantees a respawn), so the main process watches
// each managed platform and restarts workers that are dead / hung / out of bridge self-heal
// budget. Cooldown bounds restart loops; a streak of healthy ticks resets the budget.
// Cross-process note: supervision is per-process by design — the coordination primitive is the
// im.stopped tombstone (user intent) plus the worker's own im.lock single-instance guarantee.
const SUPERVISOR_DEFAULTS = {
  tickMs: 30_000, deadTicks: 2, hungTicks: 3, exhaustedTicks: 1, healthyTicks: 4,
  backoffMs: [60_000, 120_000, 300_000], probeTimeoutMs: 3_000,
};
const supervisorState = new Map(); // platformId → { dead, hung, exhausted, healthy, restarts, cooldownUntil(epoch ms) }
let supervisorTimer = null;
let supervisorStopping = false;

// Liveness probe wrapper for supervisor use: a kill decision needs a bigger budget than the
// 400ms UI probe — a busy worker's event loop may briefly exceed that without being hung.
// Test seams (opts.probe takes precedence unchanged).
function supervisorProbe(opts) {
  if (opts.probe) return opts.probe;
  const timeoutMs = opts.probeTimeoutMs ?? SUPERVISOR_DEFAULTS.probeTimeoutMs;
  return (id, port) => defaultProbe(id, port, { timeoutMs });
}

async function supervisedRestart(id, reason, opts) {
  return serializeOp(id, async () => {
    if (supervisorStopping) return false;
    if (!isSupervisedIm(id)) return false;
    if (isImStopped(id)) return false; // a user stop landed between tick and op — stand down
    // Re-probe inside the serialized op: a user-driven restart may have landed between the
    // tick's probe and this op — if the worker looks healthy now, stand down.
    const liveness = opts.liveness || getImLiveness;
    const probeOpts = { probe: supervisorProbe(opts) };
    let live;
    try { live = await liveness(id, probeOpts); }
    catch (e) { reportSwallowed('im-supervisor.reprobe', e); return false; }
    const stillTriggered =
      (reason === 'dead' && live.state === 'dead') ||
      (reason === 'hung' && live.state === 'hung') ||
      (reason === 'exhausted' && live.state === 'ready' && !!live.restartRecommended && !live.connected);
    if (!stillTriggered) return false;
    console.warn(`[CC Viewer] IM supervisor restarting '${id}' (${reason})`);
    await stopImProcess(id, opts);
    if (supervisorStopping || isImStopped(id)) return false; // never resurrect a user stop
    spawnImProcess(id, { spawnImpl: opts.spawnImpl });
    return true;
  });
}

/** One supervisor pass over all managed platforms. Returns the restart actions performed. */
export async function supervisorTickOnce(opts = {}) {
  const liveness = opts.liveness || getImLiveness;
  const now = opts.now || Date.now;
  const probeOpts = { probe: supervisorProbe(opts) };
  const actions = [];
  for (const id of listPlatforms()) {
    if (!isSupervisedIm(id)) { supervisorState.delete(id); continue; } // not managed by this process
    if (isImStopped(id)) { supervisorState.delete(id); continue; }  // explicit stop tombstone
    if (isImOpInFlight(id)) continue;                               // user lifecycle op queued/running
    let live;
    try { live = await liveness(id, probeOpts); }
    catch (e) { reportSwallowed('im-supervisor.liveness', e); continue; }
    let st = supervisorState.get(id);
    if (!st) { st = { dead: 0, hung: 0, exhausted: 0, healthy: 0, restarts: 0, cooldownUntil: 0 }; supervisorState.set(id, st); }
    const healthy = live.state === 'ready' && !!live.connected && !live.restartRecommended;
    st.healthy = healthy ? st.healthy + 1 : 0;
    if (st.healthy >= (opts.healthyTicks ?? SUPERVISOR_DEFAULTS.healthyTicks)) {
      st.restarts = 0;
      st.cooldownUntil = 0; // drop a stale cooldown so a fresh failure isn't delayed by the last era
    }
    st.dead = live.state === 'dead' ? st.dead + 1 : 0;
    st.hung = live.state === 'hung' ? st.hung + 1 : 0;
    // 'exhausted' = the worker's bridge self-heal budget is spent AND the link is still down
    // (a reconnect that already succeeded clears the trigger — no point restarting a live link).
    st.exhausted = (live.state === 'ready' && !!live.restartRecommended && !live.connected) ? st.exhausted + 1 : 0;
    const reason =
      st.dead >= (opts.deadTicks ?? SUPERVISOR_DEFAULTS.deadTicks) ? 'dead'
        : st.hung >= (opts.hungTicks ?? SUPERVISOR_DEFAULTS.hungTicks) ? 'hung'
          : st.exhausted >= (opts.exhaustedTicks ?? SUPERVISOR_DEFAULTS.exhaustedTicks) ? 'exhausted' : null;
    if (!reason || now() < st.cooldownUntil) continue;
    let acted = false;
    try { acted = await supervisedRestart(id, reason, opts); }
    catch (e) { reportSwallowed('im-supervisor.restart', e); console.error(`[CC Viewer] IM supervisor restart of '${id}' failed:`, e?.message || e); }
    if (acted) {
      st.restarts++;
      st.cooldownUntil = now() + (opts.backoffMs ?? SUPERVISOR_DEFAULTS.backoffMs)[Math.min(st.restarts - 1, SUPERVISOR_DEFAULTS.backoffMs.length - 1)];
      st.dead = st.hung = st.exhausted = st.healthy = 0;
      actions.push({ id, reason });
    }
  }
  return actions;
}

export function startImSupervisor(opts = {}) {
  if (supervisorTimer) return;
  supervisorStopping = false;
  const tickMs = opts.tickMs ?? SUPERVISOR_DEFAULTS.tickMs;
  let tickBusy = false; // setInterval does not await — never overlap two passes
  supervisorTimer = setInterval(() => {
    if (tickBusy) return;
    tickBusy = true;
    supervisorTickOnce(opts).catch((e) => reportSwallowed('im-supervisor.tick', e))
      .finally(() => { tickBusy = false; });
  }, tickMs);
  if (typeof supervisorTimer.unref === 'function') supervisorTimer.unref();
}

export function stopImSupervisor() {
  supervisorStopping = true; // in-flight ticks/restarts stand down before spawning
  if (supervisorTimer) { clearInterval(supervisorTimer); supervisorTimer = null; }
}

/** Test seam: stop the timer and drop all supervisor/op state. */
export function __resetImSupervisorForTests() {
  stopImSupervisor();
  supervisorStopping = false;
  supervisorState.clear();
  opChains.clear();
  opInFlight.clear();
}
