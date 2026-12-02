// IM 进程管理（父进程侧）—— 由主交互式 ccv 调用，负责把每个启用的 IM 作为 detached 常驻
// 子进程拉起 / 停止 / 查询状态 / 启动时 reconcile。worker 自身（cli.js runImSdkMode / `--im-sdk`，
// bare `--im` is its alias) holds im.lock; this module only reads the lock + probes liveness + spawn/kill.
//
// Design: detached + unref (worker stays online after the main ccv closes); stop kills the process
// group to clean up the worker's grandchild processes; env is an ALLOWLIST — inherit only OS
// basics/locale (+ re-added CCV_LOG_DIR / CLAUDE_CONFIG_DIR), never provider keys / PI_* / CCV_*.
// v1 has no resident supervisor (reconcile-on-startup + config-saved drive covers the main path and
// avoids multiple main processes fighting).
import { spawn as nodeSpawn, execSync } from 'node:child_process';
import { openSync, closeSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listPlatforms } from './im-config.js';
import {
  imDir, readImLock, clearImLock, isPidAlive, getImLiveness, defaultProbe,
} from './im-lock.js';

// ── In-memory runtime start state (per platform) ──
// The IM start state is intentionally NOT persisted in preferences.json: it follows the main ccv
// process (a runtime decision, not a stored preference), so a second terminal launching ccv cannot
// respawn an IM the user stopped elsewhere. The map is the local source of truth for "did THIS
// process start it"; getImProcessStatus() additionally ADOPTS any detached worker that is already
// alive (adopt-but-don't-spawn) so status stays truthful across a main-process restart.
const runtimeRunning = new Map(); // platformId → true

/** Mark a platform's runtime start state (called on successful spawn/stop). */
export function markImRunning(id, running) {
  if (running) runtimeRunning.set(id, true);
  else runtimeRunning.delete(id);
}
/** Whether this main process currently considers the IM started (local, pre-adoption). */
export function isImRunning(id) {
  return runtimeRunning.get(id) === true;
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
 * @returns {Promise<{state:string, running:boolean, connected:boolean, connectionState:string, lastError:string|null, pid:number|null, port:number|null, startedAt:string|null}>}
 */
export async function getImProcessStatus(id, opts = {}) {
  const live = await getImLiveness(id, opts);
  // Adopt-but-don't-spawn: a detached worker that is alive (e.g. survived a main restart) is still
  // processing messages, so surface it as running. This keeps status truthful without persisting
  // any start state. Dead → not running.
  markImRunning(id, live.state !== 'dead');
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
    pid: live.lock?.pid ?? null,
    port: live.lock?.port ?? null,
    startedAt: live.lock?.startedAt ?? null,
  };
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
    if (live.state !== 'dead') { markImRunning(id, true); adopted.push(id); }
    else markImRunning(id, false);
  }
  return adopted;
}

export { defaultProbe };
