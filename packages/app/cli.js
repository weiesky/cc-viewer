#!/usr/bin/env node

// Windows NTFS + Defender increase per-async-IO overhead; default 4 threads aren't enough
if (process.platform === 'win32' && !process.env.UV_THREADPOOL_SIZE) {
  process.env.UV_THREADPOOL_SIZE = '16';
}

import { readFileSync, writeFileSync, existsSync, realpathSync, unlinkSync, mkdirSync, statSync } from 'node:fs';
import { resolve, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { t } from './server/i18n.js';
import { INJECT_IMPORT, LEGACY_INJECT_IMPORTS, resolveCliPath, resolvePreferredClaudeSelection, resolveNativePath, buildShellCandidates, setLogDir, LOG_DIR, hasClaude2xWrapper, getGlobalNodeModulesDir, PACKAGES, getClaudeConfigDir, isBrowserOpenSuppressed, applyAgentTeamsDefault } from './findcc.js';
import { ensureHooks, removeAllManagedHooks, ensureOnboardingAndTrust } from './server/lib/ensure-hooks.js';
import { injectCliJsAt, removeCliJsInjectionAt, INJECT_START as _INJECT_START, INJECT_END as _INJECT_END, buildInjectBlock as _buildInjectBlock } from './server/lib/cli-inject.js';
import { inspectShellHook } from './server/lib/shell-hook-inspect.js';
import { resolveBaseConfig, externalUrlFromConfig } from './server/lib/base-url.js';
import { mergeSettingsIntoArgs } from './server/lib/settings-merge.js';
import { splitSdkLaunchArgs, resolveLaunchSystemPrompt, insertBeforeDashDash } from './server/lib/launch-config.js';
import { createHardenedCleanup, installWinKeypressFallback } from './server/lib/term-signals.js';
import { reportSwallowed } from '@ccv/core/error-report';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

// Default agent-teams (UltraPlan / AgentTeam) on unless the user explicitly
// configured the flag (shell env or settings.json). Runs before any mode dispatch,
// so the value is inherited by the spawned claude and reported by /api/claude-settings.
applyAgentTeamsDefault();

// Injection marker constants are defined in server/lib/cli-inject.js (for testability);
// This file only re-exports them for use by helpers and hooks, preserving existing behavior.
const INJECT_START = _INJECT_START;
const INJECT_END = _INJECT_END;
const INJECT_BLOCK = _buildInjectBlock(INJECT_IMPORT);


const SHELL_HOOK_START = '# >>> CC-Viewer Auto-Inject >>>';
const SHELL_HOOK_END = '# <<< CC-Viewer Auto-Inject <<<';

// L1: hook 状态只读探针(server 侧经 /api/claude-settings 暴露;inspectShellHook 的
// 实现放 server/lib/shell-hook-inspect.js,cli.js 只注入自己的模板构造器做 stale 判定)。
const _inspectShellHookState = () => inspectShellHook(buildShellHook);

// 供 server(routes/preferences.js)读取 hook 状态:GUI 启动时把最近一次检查结果写到这里,
// 避免 server 反向 import side-effectful 的 cli.js。
export const shellHookState = { installed: null, stale: null, path: null, corrupt: null, checkedAt: null };
function refreshShellHookState() {
  try {
    const r = _inspectShellHookState();
    Object.assign(shellHookState, r, { checkedAt: Date.now() });
  } catch { /* 探针失败只退化为「未知」,绝不影响启动 */ }
}

const cliPath = resolveCliPath();

// Unified "claude not found" error message: distinguishes between "Claude Code 2.x wrapper
// installed but native binary not ready (--ignore-scripts / --omit=optional / certain pnpm
// configurations)" and "claude not installed at all," giving targeted fix guidance.
function reportClaudeNotFound(cliPathHint) {
  const globalRoot = getGlobalNodeModulesDir();
  if (hasClaude2xWrapper(globalRoot)) {
    // 2.x wrapper 在场但找不到可执行二进制：大概率是 postinstall 没跑
    console.error(t('cli.claude2x.binaryMissing'));
    for (const pkg of PACKAGES) {
      const installScript = resolve(globalRoot, pkg, 'install.cjs');
      if (existsSync(installScript)) {
        console.error(`  node ${installScript}`);
        break;
      }
    }
    console.error(t('cli.claude2x.reinstallHint'));
  } else {
    // 完全没检测到 Claude Code 安装
    console.error(t('cli.inject.notFound', { path: cliPathHint || cliPath }));
    console.error(t('cli.notFound.nativeHint'));
  }
}

// Tombstone written by --uninstall; blocks the shell hook's background self-heal
// (`ccv -logger --self-heal`) from silently re-installing the integration.
// Anchored to the config dir (not LOG_DIR, which honors --log-dir/CCV_LOG_DIR
// overrides) so --uninstall and the hook always resolve the same path.
function getUninstallFlagPath() {
  return resolve(getClaudeConfigDir(), 'cc-viewer', 'uninstalled.flag');
}

function getShellConfigPath() {
  const shell = process.env.SHELL || '';
  if (shell.includes('zsh')) return resolve(homedir(), '.zshrc');
  if (shell.includes('bash')) {
    const bashProfile = resolve(homedir(), '.bash_profile');
    if (process.platform === 'darwin' && existsSync(bashProfile)) return bashProfile;
    return resolve(homedir(), '.bashrc');
  }
  return resolve(homedir(), '.zshrc');
}

function buildShellHook(isNative) {
  // Commands/flags that should pass through directly without ccv interception
  // These are non-interactive commands that don't involve API calls
  const passthroughCommands = [
    // Subcommands (no API calls)
    'doctor',      // health check for auto-updater
    'install',     // install native build
    'update',      // self-update
    'upgrade',     // alias for update
    'auth',        // authentication management
    'setup-token', // token setup
    'agents',      // list configured agents
    'plugin',      // plugin management
    'plugins',     // alias for plugin
    'mcp',         // MCP server configuration
  ];

  const passthroughFlags = [
    // Version/help info
    '--version', '-v', '--v',
    '--help', '-h',
  ];

  // Guard shared by both variants: if ccv was uninstalled, the wrapper removes
  // itself from the live shell and falls back to the real claude binary.
  // `hash -r` first — otherwise a stale command-hash entry in a long-lived
  // shell lets `command -v ccv` false-pass once after the binary is deleted.
  const ccvGoneGuard = `hash -r 2>/dev/null; command -v ccv >/dev/null 2>&1 || { unset -f claude; command claude "$@"; return; }`;

  if (isNative) {
    return `${SHELL_HOOK_START}
claude() {
  # Avoid recursion if ccv invokes claude
  if [ "$1" = "--ccv-internal" ]; then
    shift
    command claude "$@"
    return
  fi
  # If ccv is gone (uninstalled), drop this stale wrapper and use claude directly
  ${ccvGoneGuard}
  # Pass through certain commands directly without ccv interception
  case "$1" in
    ${passthroughCommands.join('|')})
      command claude "$@"
      return
      ;;
    ${passthroughFlags.join('|')})
      command claude "$@"
      return
      ;;
  esac
  ccv run -- claude --ccv-internal "$@"
}
${SHELL_HOOK_END}`;
  }

  const candidates = buildShellCandidates();
  return `${SHELL_HOOK_START}
claude() {
  # Avoid recursion if ccv invokes claude (used by the 2.x self-heal path below)
  if [ "$1" = "--ccv-internal" ]; then
    shift
    command claude "$@"
    return
  fi
  # If ccv is gone (uninstalled), drop this stale wrapper and use claude directly
  ${ccvGoneGuard}
  # Pass through certain commands directly without ccv interception
  case "$1" in
    ${passthroughCommands.join('|')})
      command claude "$@"
      return
      ;;
    ${passthroughFlags.join('|')})
      command claude "$@"
      return
      ;;
  esac
  local cli_js=""
  for candidate in ${candidates}; do
    if [ -f "$candidate" ]; then
      cli_js="$candidate"
      break
    fi
  done
  if [ -z "$cli_js" ]; then
    # cli.js 消失 → Claude Code 已升级到 2.1.114+（native-only 分发）。
    # 后台重写 hook（下次 shell 就是 native hook），当前调用直接走 native proxy 路径。
    ( ccv -logger --self-heal >/dev/null 2>&1 & )
    ccv run -- claude --ccv-internal "$@"
    return $?
  fi
  if ! grep -q "CC Viewer" "$cli_js" 2>/dev/null; then
    ccv -logger --self-heal 2>/dev/null
  fi
  command claude "$@"
}
${SHELL_HOOK_END}`;
}

function installShellHook(isNative) {
  const configPath = getShellConfigPath();
  try {
    let content = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : '';

    if (content.includes(SHELL_HOOK_START)) {
      const hook = buildShellHook(isNative);
      // Extract existing hook content
      const regex = new RegExp(`${SHELL_HOOK_START}[\\s\\S]*?${SHELL_HOOK_END}`);
      const existingMatch = content.match(regex);
      if (existingMatch && existingMatch[0] === hook) {
        return { path: configPath, status: 'exists' };
      }
      // Hook content differs: remove old and reinstall
      removeShellHook();
      content = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : '';
    }

    const hook = buildShellHook(isNative);
    const newContent = content.endsWith('\n') ? content + '\n' + hook + '\n' : content + '\n\n' + hook + '\n';
    writeFileSync(configPath, newContent);
    return { path: configPath, status: 'installed' };
  } catch (err) {
    return { path: configPath, status: 'error', error: err.message };
  }
}

function removeShellHook() {
  // 扫描所有可能的 shell 配置文件，清理所有遗留 hook
  const configPath = getShellConfigPath();
  const allPaths = new Set([configPath]);
  const home = homedir();
  for (const f of ['.zshrc', '.zprofile', '.bashrc', '.bash_profile', '.profile']) {
    allPaths.add(resolve(home, f));
  }
  // Per-file results; empty array = no file contained the hook marker
  const results = [];
  for (const p of allPaths) {
    try {
      if (!existsSync(p)) continue;
      const content = readFileSync(p, 'utf-8');
      if (!content.includes(SHELL_HOOK_START)) continue;
      const regex = new RegExp(`\\n?${SHELL_HOOK_START}[\\s\\S]*?${SHELL_HOOK_END}\\n?`, 'g');
      const newContent = content.replace(regex, '\n');
      if (newContent === content) {
        // START marker present but the block is malformed (e.g. END marker damaged):
        // leave the file untouched instead of reporting a removal that didn't happen
        results.push({ file: p, status: 'corrupt' });
        continue;
      }
      writeFileSync(p, newContent);
      results.push({ file: p, status: 'removed' });
    } catch (err) {
      results.push({ file: p, status: 'error', error: err.message });
    }
  }
  return results;
}

function injectCliJs() {
  return injectCliJsAt(cliPath, INJECT_IMPORT, LEGACY_INJECT_IMPORTS);
}

function removeCliJsInjection() {
  return removeCliJsInjectionAt(cliPath, INJECT_IMPORT, LEGACY_INJECT_IMPORTS);
}

function assertUsableClaudeSelection(selection) {
  if (selection?.error === 'configured-invalid') {
    throw new Error(
      `configured Claude executable is not launchable: ${selection.configuredPath}. `
      + 'Choose a valid executable or clear claudeExecutablePath to restore automatic discovery.',
    );
  }
  return selection;
}

async function runProxyCommand(args) {
  try {
    // P2 detection channel ①（shell-hook 形态）：`claude -c` 经 hook 变成
    // `ccv run -- claude --ccv-internal -c …`，在 proxy/server 模块加载前打标。
    markContinueEnv(args);

    // args = ['run', '--', 'command', 'claude', ...] or ['run', 'claude', ...]
    // Our hook uses: ccv run -- claude --ccv-internal "$@"
    // args[0] is 'run'.
    // If args[1] is '--', then command starts at args[2].

    let cmdStartIndex = 1;
    if (args[1] === '--') {
      cmdStartIndex = 2;
    }

    let cmd = args[cmdStartIndex];
    if (!cmd) {
      console.error('No command provided to run.');
      process.exit(1);
    }
    let cmdArgs = args.slice(cmdStartIndex + 1);

    // If cmd is 'claude' and next arg is '--ccv-internal', remove it
    // and we must use 'command claude' to avoid infinite recursion of the shell function?
    // Node spawn doesn't use shell functions, so 'claude' should resolve to the binary in PATH.
    // BUT, if 'claude' is a function in the current shell, spawn won't see it unless we use shell:true.
    // We are using shell:false (default).
    // So spawn('claude') should find /usr/local/bin/claude (the binary).
    // The issue might be that ccv itself is running in a way that PATH is weird?

    // Wait, the shell hook adds '--ccv-internal'. We should strip it before spawning.
    if (cmdArgs[0] === '--ccv-internal') {
      cmdArgs.shift();
    }

    const env = { ...process.env };
    const requestedClaude = cmd === 'claude';
    let npmCliEntry = null;
    if (requestedClaude) {
      const selection = assertUsableClaudeSelection(resolvePreferredClaudeSelection());
      if (selection?.isNpmVersion && (selection.path.endsWith('.js') || selection.path.endsWith('.cjs'))) {
        npmCliEntry = selection.path;
        cmd = process.execPath;
      } else if (selection?.path) {
        cmd = selection.path;
      }
      if (selection?.path) {
        process.env.CCV_CLAUDE_EXECUTABLE = selection.path;
        env.CCV_CLAUDE_EXECUTABLE = selection.path;
        env.DISABLE_AUTOUPDATER = '1';
      }
    }
    // Mark CLI mode BEFORE importing proxy.js: proxy.js → interceptor.js can pull in
    // server.js, whose isCliMode is evaluated once at module top level. Without this a
    // one-shot run is misread as a full GUI launch and prints the "CC Viewer started"
    // banner. Mirrors runCliMode (cli.js:476) / runSdkMode (cli.js:689).
    process.env.CCV_CLI_MODE = '1';
    // Resolve an authoritative configured executable before starting any
    // long-lived service, so fail-closed errors leave no transient proxy behind.
    const { startProxy } = await import('./server/proxy.js');
    const proxyPort = await startProxy();
    env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${proxyPort}`;
    env.CCV_PROXY_MODE = '1'; // 告诉 interceptor.js 不要再启动 server
    // 剥离 cc-viewer 的内部短路开关，避免泄漏给 claude 子进程
    delete env.CCV_SKIP_THINKING_DISPLAY;

    const settingsObj = {
      env: {
        ANTHROPIC_BASE_URL: env.ANTHROPIC_BASE_URL
      }
    };
    let settingsJson = JSON.stringify(settingsObj);

    const isClaudeCmd = requestedClaude || cmd === 'claude' || /[\\/]claude(\.exe)?$/.test(cmd);

    // Fold a user-supplied --settings into the injected settings and emit a single flag
    // (claude is last-wins for duplicate --settings; two parallel flags let the user's
    // silently clobber the injected ANTHROPIC_BASE_URL and break capture). claude only:
    // another tool's --settings belongs to that tool and must not be touched.
    // Runs on the RAW cmdArgs BEFORE the --thinking-display append below: otherwise a
    // trailing valueless user --settings would consume our appended token as its value.
    if (isClaudeCmd) {
      const settingsMerge = mergeSettingsIntoArgs(cmdArgs, settingsObj, { cwd: process.cwd() });
      if (settingsMerge.warningDetail) {
        console.warn(t('cli.settingsMergeFailed', settingsMerge.warningDetail));
      }
      settingsJson = settingsMerge.settingsJson;
      cmdArgs = settingsMerge.args;
    }

    // 注入默认 --thinking-display summarized，仅对 claude 二进制（其他命令如 `ccv run -- sometool` 跳过）。
    // 若 claude 不识别该 flag（老版本/fork）会 unknown option 崩溃——由 pty-manager.js::spawnClaude 的
    // onExit reactive retry 兜底；cli.js 这条路径是一次性子进程，没有 respawn 机会，用户需手动重试。
    // 可通过环境变量 CCV_SKIP_THINKING_DISPLAY=1 强制跳过。
    if (isClaudeCmd && process.env.CCV_SKIP_THINKING_DISPLAY !== '1') {
      const { withDefaultThinkingDisplay } = await import('./server/pty-manager.js');
      cmdArgs = withDefaultThinkingDisplay(cmdArgs);
    }

    // Headless(-p)/one-shot run link needs ccv's enhanced context too: run the full
    // system-prompt pipeline (fresh CC_SYSTEM.md / CC_APPEND_SYSTEM.md sentinels, model
    // matching, ${...} render; plain -p without -c/-r → parseResumeArgs returns null →
    // the fresh branch; -p -c/-r reuse the existing resume-pin semantics). Byte order
    // mirrors pty-manager.js: settings first (unshifted below), then user args, then the
    // injected system-prompt args (claude is last-wins; manual-flag suppression inside the
    // pipeline keeps an explicit user flag authoritative). suppressInjection stays false —
    // a one-shot process has no PTY rejected-binary set / skip-once token. An injection
    // failure must never block the spawn (same semantics as pty-manager).
    let sysPromptArgs = [];
    if (isClaudeCmd) {
      try {
        const r = resolveLaunchSystemPrompt({
          spawnDir: process.cwd(),
          extraArgs: cmdArgs,
          env: process.env,
          launchSettings: JSON.parse(settingsJson),
          insideLogDir: false,
          logDir: LOG_DIR,
        });
        sysPromptArgs = r.sysPrompt.args;
      } catch (err) {
        console.warn('[CC Viewer] system prompt build/render failed, launching without injected prompt:', err?.message || err);
      }
    }

    // Inject before the literal `--` (tokens after it are prompt text and would swallow a
    // flag), and relocate `--thinking-display` out of the prompt region too. Shared with
    // the PTY link via launch-config.js so both paths keep the same byte order.
    if (isClaudeCmd) {
      cmdArgs = insertBeforeDashDash(cmdArgs, sysPromptArgs);
    }

    cmdArgs.unshift(settingsJson);
    cmdArgs.unshift('--settings');
    if (npmCliEntry) cmdArgs.unshift(npmCliEntry);

    const child = spawn(cmd, cmdArgs, { stdio: 'inherit', env });

    child.on('exit', (code) => {
      process.exit(code);
    });

    child.on('error', (err) => {
      console.error('Failed to start command:', err);
      process.exit(1);
    });
  } catch (err) {
    console.error('Proxy error:', err);
    process.exit(1);
  }
}

// ensureHooks() extracted to server/lib/ensure-hooks.js (shared with electron/tab-worker.js)

// P2 (-c migration guidance, detection channel ①): the interceptor resolves
// CCV_CLAUDE_CONTINUE at prompt time, so setting it before the server module
// loads is sufficient — claude's own -c semantics are untouched.
function markContinueEnv(claudeArgs) {
  if (!Array.isArray(claudeArgs)) return;
  if (claudeArgs.some((a) => a === '-c' || a === '--continue' || a === '-r' || a === '--resume')) {
    process.env.CCV_CLAUDE_CONTINUE = '1';
  }
  // Explicit `-r`/`--resume` targets a session of the user's choosing, while
  // folder adoption always targets the LATEST main session — so a resume must
  // keep its pre-adoption behavior (own folder). The CONTINUE env above still
  // marks the launch for the migrate prompt.
  if (claudeArgs.some((a) => a === '-r' || a === '--resume')) {
    process.env.CCV_CLAUDE_RESUME = '1';
  }
  // `--fork-session` continues/resumes but mints a NEW session id on purpose —
  // the interceptor reads this before the server module loads so `-c` folder
  // adoption is suppressed (claude's own semantics are untouched).
  if (claudeArgs.includes('--fork-session')) {
    process.env.CCV_CLAUDE_FORK_SESSION = '1';
  }
}

// 1.7.0: legacy v1 logs still present → one localized banner line pointing at
// `ccv convert` (headless users never see the web migrate prompt).
async function printMigrationBanner() {
  try {
    const { LOG_DIR } = await import('./findcc.js');
    const { listConvertibleProjects } = await import('./server/lib/v2/convert.js');
    const { migrationStatus } = await import('./server/lib/v2/migrate-prompt.js');
    const pending = listConvertibleProjects(LOG_DIR)
      .filter((p) => migrationStatus(LOG_DIR, p).pending);
    if (pending.length > 0) {
      console.log(`  ${t('cli.v1LogsFound', { count: pending.length })}`);
    }
  } catch { /* banner is best-effort */ }
}

async function runCliMode(extraClaudeArgs = [], cwd, noOpen = false) {
  let selection;
  try {
    selection = assertUsableClaudeSelection(resolvePreferredClaudeSelection());
  } catch (err) {
    console.error(`[CC Viewer] ${err.message}`);
    process.exit(1);
  }
  const claudePath = selection?.path || null;
  const isNpmVersion = selection?.isNpmVersion || false;

  if (!claudePath) {
    reportClaudeNotFound(cliPath);
    process.exit(1);
  }

  process.env.CCV_CLAUDE_EXECUTABLE = claudePath;

  console.log(t('cli.cMode.starting'));

  const workingDir = cwd || process.cwd();

  // 注册工作区（IM worker 跳过：避免把 IM_<id>/ 目录塞进工作区选择器）
  if (!process.env.CCV_IM_PLATFORM) {
    const { registerWorkspace } = await import('./server/workspace-registry.js');
    await registerWorkspace(workingDir);
  }

  // 确保 AskUserQuestion hook 已注册到 ~/.claude/settings.json
  ensureHooks();

  // L1: shell hook 状态检查(只读;结果经 shellHookState 暴露给 /api/claude-settings,
  // 面板据此提示「重开终端使其生效」——绝不自动改用户 rc:删掉 = 不想装)。
  refreshShellHookState();

  // 2. 设置 CLI 模式标记（必须在 import proxy.js 之前，
  //    因为 proxy.js → interceptor.js 可能触发 server.js 加载，
  //    server.js 的 isCliMode 在模块顶层求值且只执行一次）
  process.env.CCV_CLI_MODE = '1';
  process.env.CCV_PROJECT_DIR = workingDir;
  process.env.CCV_PROXY_MODE = '1';
  // 当 --dangerously-skip-permissions 生效时，通知 perm-bridge 不要拦截
  if (extraClaudeArgs.includes('--dangerously-skip-permissions')) {
    process.env.CCV_BYPASS_PERMISSIONS = '1';
  }

  // 1. 启动代理
  const { startProxy } = await import('./server/proxy.js');
  const proxyPort = await startProxy();
  process.env.CCV_PROXY_PORT = String(proxyPort);

  // 3. 启动 HTTP 服务器
  const serverMod = await import('./server/server.js');

  // 等待服务器启动完成。IM worker 加 30s 死线（端口段耗尽时快速失败，见 waitForImServerPort）；
  // 普通 ccv 保持原有无限轮询行为不变。
  await waitForImServerPort(serverMod);

  const port = serverMod.getPort();
  const serverProtocol = serverMod.getProtocol();

  // IM worker：服务器监听成功后把真实端口回填进 im.lock（manager 据此做 HTTP 身份探测）
  if (process.env.CCV_IM_PLATFORM) {
    try {
      const { updateImLockPort } = await import('./server/lib/im/im-lock.js');
      updateImLockPort(process.env.CCV_IM_PLATFORM, port);
    } catch (e) {
      console.error('[CC Viewer] updateImLockPort failed:', e.message);
    }
  }

  // 3. 启动 PTY 中的 claude
  const { spawnClaude, killAllMain, onPtyExit } = await import('./server/pty-manager.js');
  const { isCodeFuseManagedEnvironment } = await import('./server/lib/codefuse-managed-mode.js');
  const codeFuseManaged = isCodeFuseManagedEnvironment();
  let managedExitCode = 0;
  let removeManagedExitListener = null;

  // CodeFuse waits for this wrapper process to finish before tearing down its engine.
  // Standalone CCV intentionally remains alive after Claude exits so the browser can reconnect.
  const cleanup = createHardenedCleanup({
    doCleanup: () => {
      // A signal-driven kill also produces a PTY exit event. Unsubscribe first so that event
      // cannot look like a second cleanup request and force the hardened 130 exit path.
      removeManagedExitListener?.();
      removeManagedExitListener = null;
      // Kill ALL main PTYs, not just the active one — cross-project /resume keeps
      // the previous project's main PTY alive, and it must not outlive this process
      // as an orphan (node-pty children are session leaders; no OS cascade kill).
      // killAllMain is idempotent and equals killPty() in the single-PTY case.
      killAllMain();
      // Reap scratch/resume children too — without this they outlive the main
      // process as orphans (node-pty children are session leaders; the OS does
      // not cascade-kill them). killAllScratch is idempotent.
      return Promise.all([
        serverMod.stopViewer(),
        import('./server/scratch-pty-manager.js')
          .then(({ killAllScratch }) => killAllScratch())
          .catch((e) => reportSwallowed('cli.cleanup.scratch', e)),
      ]);
    },
    exit: (code) => process.exit(code ?? managedExitCode),
  });

  if (codeFuseManaged) {
    removeManagedExitListener = onPtyExit((exitCode) => {
      managedExitCode = Number.isInteger(exitCode) ? exitCode : 1;
      cleanup();
    });
  }

  try {
    await spawnClaude(proxyPort, workingDir, extraClaudeArgs, claudePath, isNpmVersion, port, serverProtocol, serverMod.getInternalToken());
  } catch (err) {
    removeManagedExitListener?.();
    removeManagedExitListener = null;
    console.error('[CC Viewer] Failed to spawn Claude:', err.message);
    await serverMod.stopViewer();
    process.exit(1);
  }

  // Keep the launcher-verified executable available to later workspace launches
  // (POST /api/workspaces/launch → deps.workspaceClaudePath). Without this the
  // route falls back to resolveNativePath(), which can pick a DIFFERENT binary
  // than the one just spawned (e.g. the npm global build instead of the
  // CodeFuse-managed one) — on managed machines that binary is SIGKILLed on
  // exec, so a [+] project launch dies instantly (the "terminal loads history
  // but claude never starts" bug). Restores the wiring dropped in f209f508.
  serverMod.setWorkspaceClaudeArgs(extraClaudeArgs);
  serverMod.setWorkspaceClaudePath(claudePath, isNpmVersion);

  serverMod.setRestartHandler(async (version) => {
    const { launchRestart } = await import('./server/lib/restart.js');
    await launchRestart({ ...ccvLaunch, version, accessToken: serverMod.getAccessToken() });
    setImmediate(cleanup);
  });

  // 4. 自动打开浏览器
  const protocol = serverMod.getProtocol();
  const _cfg = resolveBaseConfig();
  const url = `${protocol}://127.0.0.1:${port}${_cfg.basePath}`;
  const _token = serverMod.getAccessToken();
  // CCV_BASE_URL with a host: auto-open and the External line use the public URL (carrying
  // ccv's own ?token= — without it the default token auth makes the remote link a 403 dead
  // link). No request context here, so the scheme is the explicit value or https by default.
  const externalUrl = externalUrlFromConfig(_cfg, { token: _token });
  const openUrl = externalUrl || url;
  if (!noOpen) {
    try {
      // URL 含 & 在 cmd.exe 下会被当命令分隔符切断 query；用 spawn 数组传参避免 shell interpolation。
      // Win 上 `start` 是 cmd.exe 内置不是 .exe，必须 shell:true；用 spawn + 数组让 Node 自己 escape。
      // 第二个 arg '""' 是 `start` 的 window-title 占位（否则 start 会把 URL 当 title）。
      const { spawn } = await import('node:child_process');
      // Headless/container envs may lack xdg-open/open/start → spawn asynchronously emits an 'error' event,
      // which try/catch cannot catch (it only catches synchronous throws); without a handler the process
      // would crash. Swallow it here as a best-effort fallback.
      let child;
      if (process.platform === 'win32') {
        child = spawn('cmd.exe', ['/c', 'start', '""', openUrl], { stdio: 'ignore', detached: true, windowsHide: true });
      } else {
        const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
        child = spawn(cmd, [openUrl], { stdio: 'ignore', detached: true });
      }
      child.on('error', () => {});
      child.unref();
    } catch {}
  }

  console.log(`CC Viewer:`);
  console.log(`  ➜ Local:   ${url}`);
  if (externalUrl) console.log(t('server.startedExternal', { url: externalUrl }));
  const _lanIps = serverMod.getAllLocalIps();
  for (const _ip of _lanIps) {
    console.log(`  ➜ Network: ${protocol}://${_ip}:${port}${_cfg.basePath}?token=${_token}`);
  }
  // 密码登录已启用时,把当前密码打印出来 —— 否则 `ccv --usePassword`(随机密码)在 CLI 模式下
  // 用户无从得知密码(server.js 的密码打印只在非 CLI 模式生效)。空密码=无防护,给出警告。
  const _auth = serverMod.getAuthConfig && serverMod.getAuthConfig();
  if (_auth && _auth.enabled) {
    if (_auth.password === '') console.error(`  ${t('server.passwordEmptyWarn')}`);
    else console.log(`  ${t('server.passwordActive', { password: _auth.password })}`);
  }
  await printMigrationBanner();

  // 5. 注册退出处理（hardened：watchdog 5s 强退 + 连按 Ctrl+C 立退，
  //    防 Windows 上 ConPTY kill / IM teardown 挂住导致"Ctrl+C 完全无反应"）
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  process.on('exit', () => removeManagedExitListener?.());
  // Windows 兜底：ConPTY 下控制台 Ctrl+C 事件偶发不送达（SIGINT 永不触发），
  // raw mode keypress 直连 cleanup。silent 模式本地终端无人读 stdin，无副作用；
  // darwin / 非 TTY 内部自动跳过。
  installWinKeypressFallback({ onInterrupt: cleanup });
}

// CodeFuse config-dir fallback: when the worker is launched directly (not via
// the CodeFuse engine), CLAUDE_CONFIG_DIR is unset and Claude would fall back
// to ~/.claude/ — which may lack .claude.json and trigger the first-run
// onboarding/trust dialogs. Probe the known CodeFuse config dirs and pin the
// one that already has a .claude.json so the worker inherits the engine's
// pre-seeded trust state. Shared by runImMode (PTY) and runImSdkMode (SDK).
function resolveImClaudeConfigDir() {
  if (process.env.CLAUDE_CONFIG_DIR) return;
  const home = homedir();
  const candidates = [
    process.env.CCV_CODEFUSE_ENGINE_CC,
    join(home, '.codefuse', 'engine', 'cc'),
    join(home, '.codefuse', 'fuse', 'engine', 'cc'),
  ];
  const cfEngineCc = candidates.find((p) => p && existsSync(join(p, '.claude.json')));
  if (cfEngineCc) {
    process.env.CLAUDE_CONFIG_DIR = cfEngineCc;
  }
}

// Wait for the worker's HTTP server to bind, with a 30s deadline: when the IM port
// range (7050-7099) is exhausted getPort() stays 0 and the worker would otherwise idle
// forever holding im.lock (port:null). On timeout we exit (the exit hook releases the
// lock) so the user sees the failure fast and the manager can reap it. Shared by
// runCliMode and runImSdkMode.
async function waitForImServerPort(serverMod) {
  const _imPortDeadline = process.env.CCV_IM_PLATFORM ? Date.now() + 30000 : null;
  await new Promise((resolve, reject) => {
    const check = () => {
      const port = serverMod.getPort();
      if (port) return resolve(port);
      if (_imPortDeadline && Date.now() > _imPortDeadline) {
        return reject(new Error('no free port in 7050-7099 within 30s'));
      }
      setTimeout(check, 100);
    };
    setTimeout(check, 200);
  }).catch((e) => {
    console.error('[CC Viewer] IM worker could not bind a port:', e.message);
    process.exit(1); // process.on('exit') 会按身份释放 im.lock
  });
}

// legacy PTY 形态的 IM worker（隐藏排障口 `--im-pty`）。本质是「在 IM_<id>/ 工作目录、绑 127.0.0.1、
// skip-permissions」的 runCliMode，外加：全局唯一锁、CC_APPEND_SYSTEM.md 人格预置/迁移、IM 专属 env。
// 注意：裸 `--im` 与 `--im-sdk` 现在都走 runImSdkMode（SDK），本函数仅由 --im-pty 触发。
async function runImMode(platformId) {
  const { getDescriptor, loadConfig } = await import('./server/lib/im/im-config.js');
  const { applyImProxyProfile } = await import('./server/lib/im/im-proxy-profile.js');
  if (!getDescriptor(platformId)) {
    console.error(t('cli.imUnknownPlatform', { id: platformId }));
    process.exit(1);
  }

  const { acquireImLock, releaseImLock, imDir } = await import('./server/lib/im/im-lock.js');
  const { ensureImAppendSystem, migrateImClaudeMd } = await import('./server/lib/im/im-append-system.js');
  const { ensureImBuiltinSkills } = await import('./server/lib/im/im-skills.js');

  const dir = imDir(platformId);
  mkdirSync(dir, { recursive: true });

  // 全局唯一：被活进程持有则拒绝启动（loser 退出，manager 会观察到子进程秒退）
  const lockRes = acquireImLock(platformId);
  if (!lockRes.ok) {
    console.error(t('cli.imAlreadyRunning', { id: platformId, pid: lockRes.holder?.pid ?? '?' }));
    process.exit(3);
  }
  // 退出时按身份释放锁（exit 同步钩子在 process.exit()/SIGINT/SIGTERM→cleanup 后仍执行；
  // SIGKILL 不触发，由 manager 的 getImLiveness 兜底清理陈旧锁）
  process.on('exit', () => { try { releaseImLock(platformId, process.pid); } catch { /* noop */ } });

  // 一次性把遗留的 CLAUDE.md 迁为 CC_APPEND_SYSTEM.md（幂等：迁移=rename 移动、内容不丢；目标已有内容时不动 CLAUDE.md）；再确保默认存在。
  // 该文件由 pty-manager 启动 claude 时自动注入为 --append-system-prompt-file（追加系统提示，比旧
  // CLAUDE.md 项目记忆更难被来信指令绕过）。失败非致命：worker 照常启动。
  try { migrateImClaudeMd(platformId, dir); }
  catch (e) { console.warn('[CC Viewer] migrateImClaudeMd failed (non-fatal):', e.message); }
  try { ensureImAppendSystem(platformId, dir); }
  catch (e) { console.warn('[CC Viewer] ensureImAppendSystem failed (non-fatal):', e.message); }

  // 受管同步内置默认技能（manage-ccv-projects：列出/启动 ccv 项目 + 自我介绍）。失败非致命：worker 照常启动。
  try { ensureImBuiltinSkills(platformId, dir); }
  catch (e) { console.warn('[CC Viewer] ensureImBuiltinSkills failed (non-fatal):', e.message); }

  // 以下 env 必须在 import server.js（runCliMode 内）之前设置：server 顶层读 START_PORT/MAX_PORT/HOST。
  process.env.CCV_IM_PLATFORM = platformId;
  process.env.CCV_START_PORT = process.env.CCV_START_PORT || '7050'; // IM 端口段从 7050 起
  process.env.CCV_MAX_PORT = process.env.CCV_MAX_PORT || '7099';
  process.env.CCV_HOST = '127.0.0.1';  // 仅 loopback：不把 skip-perms 端点暴露到局域网
  process.env.CCV_IM_DENY = '1';       // 启用 perm-bridge 的 IM 硬拦截层
  // IM 人格(CC_APPEND_SYSTEM.md)必须始终注入：清掉全局 opt-out，使手动启动 worker 也不被它关掉
  // （manager 拉起的 worker 由 buildChildEnv 已剥离全部 CCV_*，此处对其为 no-op，仅覆盖手动启动路径）。
  delete process.env.CCV_DISABLE_AUTO_SYSTEM_PROMPT;

  // CodeFuse config-dir fallback（见 resolveImClaudeConfigDir 注释）。必须在 runCliMode 之前
  // 解析，确保 ensureHooks() 与子进程读取同一目录。
  await resolveImClaudeConfigDir();

  // Pin cwd to the IM dir so the interceptor binds this platform's workspace (IM_<id>), and apply
  // the platform's proxy-profile pin BEFORE runCliMode imports server/proxy.js (which loads the
  // interceptor). Same contract as runImSdkMode; non-fatal on write failure.
  process.chdir(dir);
  try { applyImProxyProfile(platformId, loadConfig(platformId).proxyProfileId); }
  catch (err) { reportSwallowed('cli.imProxyProfileApply', err); }

  // worker 全自动：skip-permissions + 不开浏览器，工作目录设为 IM_<id>/
  return runCliMode(['--dangerously-skip-permissions'], dir, true);
}

// SDK 版常驻 IM worker：无 PTY、无 TUI 确认框（彻底规避 "Yes, I accept" 卡死），Claude 走 Agent SDK query()。
// 与 runImMode 共享：全局唯一锁、IM_<id>/ 工作目录、CC_APPEND_SYSTEM.md 人格、内置技能、
// 7050-7099 loopback 端口段、CCV_IM_DENY=1 硬拦截。由 im-process-manager 以 `--im-sdk`（或裸 `--im`）拉起。
async function runImSdkMode(platformId) {
  const { getDescriptor, loadConfig } = await import('./server/lib/im/im-config.js');
  const { applyImProxyProfile } = await import('./server/lib/im/im-proxy-profile.js');
  if (!getDescriptor(platformId)) {
    console.error(t('cli.imUnknownPlatform', { id: platformId }));
    process.exit(1);
  }

  // 0) SDK 可用性：硬依赖缺失时在取锁前回退 legacy PTY worker（最差退回今天的形态，不二次取锁）。
  let sdkManager;
  try {
    sdkManager = await import('./server/lib/sdk-manager.js');
    if (!sdkManager.isSdkAvailable()) throw new Error('query not available');
  } catch {
    console.warn(t('cli.imSdkUnavailable', { id: platformId }));
    return runImMode(platformId);
  }

  const { acquireImLock, releaseImLock, imDir, updateImLockPort } = await import('./server/lib/im/im-lock.js');
  const { ensureImAppendSystem, migrateImClaudeMd } = await import('./server/lib/im/im-append-system.js');
  const { ensureImBuiltinSkills } = await import('./server/lib/im/im-skills.js');

  const dir = imDir(platformId);
  mkdirSync(dir, { recursive: true });
  // Pin the process cwd to the IM dir so the interceptor binds this platform's workspace
  // (IM_<id>) even when a worker is hand-started from another directory; manager-spawned
  // workers already run with cwd=dir, so this is a no-op there.
  process.chdir(dir);

  // 1) 全局唯一锁（与 runImMode 一致；exit 钩子按身份释放）
  const lockRes = acquireImLock(platformId);
  if (!lockRes.ok) {
    console.error(t('cli.imAlreadyRunning', { id: platformId, pid: lockRes.holder?.pid ?? '?' }));
    process.exit(3);
  }
  process.on('exit', () => { try { releaseImLock(platformId, process.pid); } catch { /* noop */ } });

  // 2) 人格/技能（失败非致命，worker 照常启动）
  try { migrateImClaudeMd(platformId, dir); }
  catch (e) { console.warn('[CC Viewer] migrateImClaudeMd failed (non-fatal):', e.message); }
  try { ensureImAppendSystem(platformId, dir); }
  catch (e) { console.warn('[CC Viewer] ensureImAppendSystem failed (non-fatal):', e.message); }
  try { ensureImBuiltinSkills(platformId, dir); }
  catch (e) { console.warn('[CC Viewer] ensureImBuiltinSkills failed (non-fatal):', e.message); }

  // 3) IM env —— 必须早于任何 server/proxy/interceptor import（它们的 isCliMode/isSdkMode/
  //    _imCaptureEnabled 在模块顶层只求值一次）。
  process.env.CCV_IM_PLATFORM = platformId;
  process.env.CCV_START_PORT = process.env.CCV_START_PORT || '7050';
  process.env.CCV_MAX_PORT = process.env.CCV_MAX_PORT || '7099';
  process.env.CCV_HOST = '127.0.0.1';
  process.env.CCV_IM_DENY = '1';
  delete process.env.CCV_DISABLE_AUTO_SYSTEM_PROMPT; // IM 人格始终注入

  // CodeFuse config-dir 探测（与 runImMode 共用 helper），之后固化信任语义。
  await resolveImClaudeConfigDir();

  // 4) 信任语义：幂等 pre-seed。SDK 不渲染 TUI 确认框（不卡），但未信任目录会让项目级
  //    permissions.allow 被忽略、权限判定落入不确定路径 —— 显式预置让 worker 行为确定可复现。
  try { ensureOnboardingAndTrust({ configDir: process.env.CLAUDE_CONFIG_DIR, workspacePath: dir }); }
  catch (e) { console.warn('[CC Viewer] ensureOnboardingAndTrust failed (non-fatal):', e.message); }

  // 5) claude 二进制解析（与 runSdkMode 一致：headless 下被安全软件 SIGKILL 的 PATH claude 风险同款）。
  //    IM worker 无人值守：解析不到必须 fail-fast（与 PTY runCliMode 一致），否则 worker 以
  //    ready 状态挂到 manager 面板、直到首条消息才在 SDK 内失败并拖成 2 分钟超时。
  let sdkClaudeSelection = null;
  try { sdkClaudeSelection = assertUsableClaudeSelection(resolvePreferredClaudeSelection()); }
  catch (err) { console.error(`[CC Viewer] ${err.message}`); process.exit(1); }
  const sdkClaudePath = sdkClaudeSelection?.path || null;
  if (!sdkClaudePath) { reportClaudeNotFound(null); process.exit(1); }
  process.env.CCV_CLAUDE_EXECUTABLE = sdkClaudePath;

  // 6) SDK/CLI 标记 + 回环代理（同 runSdkMode；务必在 import server.js 之前）。
  process.env.CCV_CLI_MODE = '1';
  process.env.CCV_SDK_MODE = '1';
  process.env.CCV_PROJECT_DIR = dir;
  process.env.CCV_PROXY_MODE = '1';
  // Apply this platform's pinned proxy profile BEFORE importing proxy.js — that import runs
  // setupInterceptor(), and interceptor.js binds the workspace from process.cwd() (= IM_<id>)
  // and reads <LOG_DIR>/IM_<id>/active-profile.json at module top. Non-fatal: on failure the
  // worker falls back to the existing/global profile.
  try { applyImProxyProfile(platformId, loadConfig(platformId).proxyProfileId); }
  catch (err) { reportSwallowed('cli.imProxyProfileApply', err); }
  const { startProxy } = await import('./server/proxy.js');
  const proxyPort = await startProxy();
  process.env.CCV_PROXY_PORT = String(proxyPort);

  // 7) server（import 即异步自启动）。SDK worker 的 IM bridge 由下方步骤 13 启动，
  //    server.js 的 PTY bridge 已被 !isSdkMode 门控跳过。
  const serverMod = await import('./server/server.js');
  await waitForImServerPort(serverMod);
  const port = serverMod.getPort();
  const { basename } = await import('node:path');

  // 8) 回填 im.lock 端口（manager 的身份探测依赖它）。
  try { updateImLockPort(platformId, port); }
  catch (e) { console.error('[CC Viewer] updateImLockPort failed:', e.message); }

  // 9) 子进程 env（对齐 runSdkMode；绝不注入 CCVIEWER_PORT —— settings bridges 在 SDK 模式休眠）。
  //    卫生：IM 专属开关只留父进程（硬 deny 由父进程 sdk-manager 的 in-process PreToolUse hook 执行），不进 claude 子进程。
  const proxyBaseUrl = `http://127.0.0.1:${proxyPort}`;
  const editorScript = resolve(__dirname, 'server', 'lib', 'ccv-editor.js');
  const childEnv = {
    ...process.env,
    ANTHROPIC_BASE_URL: proxyBaseUrl,
    CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1',
    CCV_PROXY_MODE: '1',
    CCV_LOG_DIR: process.env.CCV_LOG_DIR || LOG_DIR,
    DISABLE_AUTOUPDATER: '1',
    EDITOR: `${process.execPath} ${editorScript}`,
    VISUAL: `${process.execPath} ${editorScript}`,
    CCV_EDITOR_PORT: String(port),
  };
  delete childEnv.CCV_SKIP_THINKING_DISPLAY;
  delete childEnv.CCV_WORKSPACE_MODE;
  delete childEnv.CCV_ELECTRON_MULTITAB;
  delete childEnv.CCV_IM_PLATFORM;
  delete childEnv.CCV_IM_DENY;

  // 占位 ANTHROPIC_API_KEY：cc-viewer 场景真实鉴权由 proxy 层注入（激活 profile 的 apiKey 从
  // credential vault 解密后写入出站头），子进程本身无凭据；不注入占位 key 时 claude 启动的
  // 未认证检查会报 "Not logged in / Please run /login"。注入后真实鉴权仍由 proxy 覆盖。
  // ensureApiKeyApproved 让交互 TUI 静默采纳该 key（写入 .claude.json approved）。
  const { ensurePlaceholderApiKey, resolveEffectiveApiKey, ensureApiKeyApproved } = await import('./server/lib/anthropic-auth-placeholder.js');
  if (ensurePlaceholderApiKey(childEnv)) {
    ensureApiKeyApproved({ configDir: process.env.CLAUDE_CONFIG_DIR, key: resolveEffectiveApiKey(childEnv) });
  }

  // 10) settings：代理 URL + IM permissions.deny（与 PTY worker 的 --settings 注入同一份 helper）。
  const { buildImDenySettings } = await import('./server/lib/im/im-permissions.js');
  const settingsObj = { env: { ANTHROPIC_BASE_URL: proxyBaseUrl }, ...buildImDenySettings() };

  // 11) 初始化 SDK 会话。bypassPermissions 对等现有 --dangerously-skip-permissions（bypass 下 CLI
  //     不调 canUseTool，IM 拦截由 sdk-manager 的 in-process PreToolUse hook 执行）；unattended 让
  //     交互工具经该 hook 立即裁决（无人值守不挂起）；insideLogDir 跳过模型 prompt 匹配以保护人格。
  const { runWaterfallHook } = await import('./server/lib/plugin-loader.js');
  const { getImLiveText, resetImLiveText } = await import('./server/interceptor.js');
  let lastResultText = '';
  const handleTurnEnd = ({ sessionId, ts, cwd, resultText }) => {
    // 归属过滤：worker Web UI 可能另开 cwd 的 SDK 会话（worker 注册了全套 setSdk* 回调）。
    // 它们的 turn_end 不属于本 IM 机器人 —— 不重置兜底文本、不广播，避免吃掉 IM 在飞槽位 /
    // 覆盖 IM 的回复文本（review-correctness P2-3 / concurrency 回合归属）。
    if (cwd && resolve(cwd) !== resolve(dir)) return;
    // 每个回合结束都重置：出错/中断的回合 resultText 为 null，必须清空而非保留上一轮的
    // 文本 —— 否则 getReplyText() 在实时文本为空时会把上一轮的旧答复再发一遍（P2-1）。
    lastResultText = typeof resultText === 'string' ? resultText : '';
    if (typeof serverMod.broadcastTurnEnd !== 'function') {
      console.warn('[sdk] serverMod.broadcastTurnEnd is not a function (export missing?); turn-end signal dropped');
      return;
    }
    // SDK 无 Stop hook：result 是唯一权威 turn_end。transcriptPath 传 null —— 出站文本由
    // bridge 的 getReplyText()（interceptor 实时文本优先、resultText 兜底）提供。
    try { serverMod.broadcastTurnEnd(sessionId, ts, null, cwd); }
    catch (err) { console.warn('[sdk] broadcastTurnEnd threw:', err?.message); }
  };
  // 会话死亡/迭代器异常不触发 onTurnEnd（sdk-manager 只走 _notifyQueryError）。同步清空
  // lastResultText，避免 bridge 空闲合成 turn_end 时回退到上一轮的旧答复重发（P2-3）。
  const handleQueryError = (message, meta) => { lastResultText = ''; serverMod.broadcastWsMessage({ type: 'sdk-error', message, ...(meta || {}) }); };
  const loopStart = (p) => { try { serverMod.broadcastAgentLoopStart?.(p); } catch { /* best-effort */ } };
  const loopEnd = (p) => { try { serverMod.broadcastAgentLoopEnd?.(p); } catch { /* best-effort */ } };

  sdkManager.initSdkSession(dir, basename(dir), {
    broadcastWs: (msg) => serverMod.broadcastWsMessage(msg),
    permissionMode: 'bypassPermissions',
    unattended: true,
    insideLogDir: true,
    env: childEnv,
    settings: settingsObj,
    model: null,
    claudeExecutable: sdkClaudePath,
    launchResume: null, // IM worker 每次全新会话（与 PTY 一致）
    userArgs: [],
    runWaterfallHook,
    onTurnEnd: handleTurnEnd,
    onQueryError: handleQueryError,
    onAgentLoopStart: loopStart,
    onAgentLoopEnd: loopEnd,
  });
  sdkManager.setSdkProcessWiring({
    onTurnEnd: handleTurnEnd,
    onQueryError: handleQueryError,
    onAgentLoopStart: loopStart,
    onAgentLoopEnd: loopEnd,
    broadcastWs: (msg) => serverMod.broadcastWsMessage(msg),
    runWaterfallHook,
  });
  // 进程级 launch 模板（与 runSdkMode 对齐）：worker 的 Web UI 若「新建工作区」，新 cwd 的会话
  // 经 routes/workspaces.js → createSdkSession 继承此模板，拿到 proxy env/settings/claude 二进制，
  // 否则新会话会绕过回环代理、无 transcript、permissionMode 落回 default（review P2-6/P2-2）。
  // 模板刻意不含 unattended/insideLogDir —— 那是 IM 工作目录专属，新建的普通工作区不应继承。
  sdkManager.setSdkLaunchConfig({
    permissionMode: 'bypassPermissions',
    env: childEnv,
    settings: settingsObj,
    model: null,
    userArgs: [],
    claudeExecutable: sdkClaudePath,
  });

  // 12) 注册 server 侧 sdk-* 回调（worker 的 Web UI 可用）。
  serverMod.setSdkResolveApproval(sdkManager.resolveApproval);
  serverMod.setSdkCancelApproval(sdkManager.cancelApproval);
  serverMod.setSdkAutoCancelApproval(sdkManager.autoCancelApproval);
  serverMod.setSdkSendUserMessage(sdkManager.sendUserMessage);
  serverMod.setSdkForceSendUserMessage(sdkManager.forceSendUserMessage);
  serverMod.setSdkInterruptTurn(sdkManager.interruptTurn);
  serverMod.setSdkRetryTurn(sdkManager.retryInterruptedTurn);
  serverMod.setSdkGetPendingApprovals(sdkManager.getPendingApprovals);
  serverMod.setSdkGetInitSnapshot(sdkManager.getSdkInitSnapshot);
  serverMod.setSdkGetSkillsSnapshot(sdkManager.getSkillsSnapshot);
  serverMod.setSdkGetContextUsageSnapshot(sdkManager.getContextUsageSnapshot);
  serverMod.setSdkGetMcpStatusSnapshot(sdkManager.getMcpStatusSnapshot);
  serverMod.setSdkGetSessionStateSnapshot(sdkManager.getSessionStateSnapshot);
  serverMod.setSdkGetTurnGate(sdkManager.getTurnGate);
  serverMod.setSdkGetSdkTaskSnapshot(sdkManager.getSdkTaskSnapshot);
  serverMod.setSdkResolveBoundPrimaryInstanceKey(sdkManager.resolveBoundPrimaryInstanceKey);
  serverMod.setSdkSendQueuedNow(sdkManager.sendQueuedNow);
  serverMod.setSdkRemoveQueued(sdkManager.removeQueued);
  serverMod.setSdkClearQueued(sdkManager.clearQueued);
  serverMod.setSdkGetQueueSnapshot(sdkManager.getQueueSnapshot);

  // 13) 启动 SDK 形状的 IM bridge —— 必须在 initSdkSession 之后（session 已注册，消息不丢）。
  const imCore = await import('./server/lib/im/im-bridge-core.js');
  await imCore.startBridge(platformId, {
    // 入站：结构化推送（sendUserMessage），无需 bracketed-paste 转义帧。
    sendPrompt: (text, cb) => {
      // 回合起点重置兜底文本（与 armActiveInjection 的 resetLiveText 对称）：死亡/中断路径不触发
      // onTurnEnd/onQueryError，若不清空，bridge 空闲合成 turn_end 时会把上一轮旧答复重发（P1-4）。
      lastResultText = '';
      let p;
      try { p = sdkManager.sendUserMessage(text, { cwd: dir }); }
      catch (e) { reportSwallowed('cli.imSdkSend', e); cb?.(false); return; }
      // sendUserMessage 的 promise 在回合结束才 resolve，绝不能 await；仅投递前失败才 cb(false)。
      Promise.resolve(p).then(() => cb?.(true), (err) => {
        console.warn('[CC Viewer] IM SDK send failed:', err?.message || err);
        cb?.(false);
      });
    },
    interrupt: () => { try { sdkManager.interruptTurn({ cwd: dir }); } catch { /* best-effort */ } },
    // 会话存在性走真实查询：会话被移除/关闭时快速回 noSession（review-concurrency P1-2），
    // 而不是把每条消息排进 SDK 队列、占住单飞槽拖到 2 分钟超时。子进程死亡仍由 sdk-manager 自愈重建
    // （session 记录还在 → hasSession 为 true，不影响自愈）。
    isSessionAvailable: () => sdkManager.hasSession({ cwd: dir }),
    isStreaming: () => {
      const snap = sdkManager.getSessionStateSnapshot({ cwd: dir });
      return !!snap && (snap.state === 'running' || snap.state === 'requires_action');
    },
    // 出站：interceptor 逐字文本（与流式卡片同源、回合内 reset）优先；采不到时退回 SDK result 全文。
    getReplyText: () => getImLiveText() || lastResultText,
    getConfig: () => loadConfig(platformId),
    getLiveText: () => getImLiveText(),
    resetLiveText: () => resetImLiveText(),
  });

  // 14) 日志 + 退出清理（同 runSdkMode；serverMod.stopViewer → imCore.stopAll 回收 bridge）。
  const protocol = serverMod.getProtocol();
  const _cfg = resolveBaseConfig();
  console.log('CC Viewer (SDK mode):');
  console.log(`  ➜ Local:   ${protocol}://127.0.0.1:${port}${_cfg.basePath}`);
  const _token = serverMod.getAccessToken();
  for (const _ip of serverMod.getAllLocalIps()) {
    console.log(`  ➜ Network: ${protocol}://${_ip}:${port}${_cfg.basePath}?token=${_token}`);
  }
  const cleanup = createHardenedCleanup({
    doCleanup: () => {
      try { sdkManager.stopSession(); } catch { /* noop */ }
      return Promise.all([
        serverMod.stopViewer(),
        import('./server/scratch-pty-manager.js')
          .then(({ killAllScratch }) => killAllScratch())
          .catch((e) => reportSwallowed('cli.cleanup.scratch', e)),
      ]);
    },
  });
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  installWinKeypressFallback({ onInterrupt: cleanup });
  serverMod.setRestartHandler(async (version) => {
    const { launchRestart } = await import('./server/lib/restart.js');
    await launchRestart({ ...ccvLaunch, version, accessToken: serverMod.getAccessToken() });
    setImmediate(cleanup);
  });
}

async function runSdkMode(extraClaudeArgs = [], cwd, noOpen = false) {
  // 检查 SDK 是否可用
  let sdkManager;
  try {
    sdkManager = await import('./server/lib/sdk-manager.js');
    if (!sdkManager.isSdkAvailable()) throw new Error('query not available');
  } catch {
    console.warn('[CC Viewer] Agent SDK not available, falling back to PTY mode (-C)');
    return runCliMode(extraClaudeArgs, cwd, noOpen);
  }

  const workingDir = cwd || process.cwd();

  // 注册工作区
  const { registerWorkspace } = await import('./server/workspace-registry.js');
  await registerWorkspace(workingDir);

  // 不需要 ensureHooks — SDK canUseTool 处理 AskUserQuestion + 权限；
  // 也不向子进程注入 CCVIEWER_PORT，让 CCV 的 settings bridges 保持休眠，避免双通道审批。

  // 设置环境标记（必须在 import proxy.js / server.js 之前 — proxy.js → interceptor.js
  // 可能触发 server.js 加载，而 server.js 的 isCliMode/isSdkMode 在模块顶层求值且只执行一次）
  process.env.CCV_CLI_MODE = '1';
  process.env.CCV_SDK_MODE = '1';
  process.env.CCV_PROJECT_DIR = workingDir;
  process.env.CCV_PROXY_MODE = '1';

  // 启动本地回环代理 — SDK 子进程的 API 流量经 ANTHROPIC_BASE_URL 指向这里，
  // 报文捕获/落盘/流式推送与 PTY 模式走同一条 wire 通路
  const { startProxy } = await import('./server/proxy.js');
  const proxyPort = await startProxy();
  process.env.CCV_PROXY_PORT = String(proxyPort);

  // 启动 HTTP 服务器
  const serverMod = await import('./server/server.js');

  await new Promise(resolve => {
    const check = () => {
      const port = serverMod.getPort();
      if (port) resolve(port);
      else setTimeout(check, 100);
    };
    setTimeout(check, 200);
  });

  const port = serverMod.getPort();
  const { basename } = await import('node:path');

  // 解析 permission mode from CLI args
  // --d / --dangerously-skip-permissions → bypassPermissions（跳过所有权限检查）
  // --ad / --allow-dangerously-skip-permissions → default（只是允许用户后续切换，不立即跳过）
  let permissionMode = 'default';
  if (extraClaudeArgs.includes('--dangerously-skip-permissions')) {
    permissionMode = 'bypassPermissions';
  }

  // 合并用户 --settings 与注入的 env.ANTHROPIC_BASE_URL（与 PTY 的 --settings 注入
  // 等价、同一 helper，注入键优先）；SDK 模式下经 options.settings 传给 query()。
  // settingsMerge.args 已剥离 --settings；其余参数（--model/-c/-r 等）的映射后续接入。
  const proxyBaseUrl = `http://127.0.0.1:${proxyPort}`;
  const settingsMerge = mergeSettingsIntoArgs(extraClaudeArgs, { env: { ANTHROPIC_BASE_URL: proxyBaseUrl } }, { cwd: workingDir });
  if (settingsMerge.warningDetail) {
    console.warn(`[CC Viewer] --settings merge failed (${settingsMerge.warningDetail.reason}): ${settingsMerge.warningDetail.value}`);
  }

  // 子进程 env：代理指向 + 禁自动更新 + EDITOR 劫持（对齐 pty-manager 的注入面；
  // 刻意不注入 CCVIEWER_PORT/PROTOCOL/INTERNAL_TOKEN — settings bridges 在 SDK 模式休眠）
  const editorScript = resolve(__dirname, 'server', 'lib', 'ccv-editor.js');
  const childEnv = {
    ...process.env,
    ANTHROPIC_BASE_URL: proxyBaseUrl,
    // Opt the CLI child into emitting `session_state_changed` messages (idle /
    // running / requires_action) — the authoritative turn-level busy signal the
    // conversation spinner needs. Gated emission point in the CLI binary; harmless
    // on older CLIs (unknown env is ignored, sdk-manager falls back to
    // push-running/result-idle broadcasts). Top-level childEnv, not settings.env:
    // the settings merge path could be overridden by user settings.
    CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1',
    // 与 PTY 子进程同款(pty-manager.js:247):SDK 子进程的 cli.js 若已被 -logger/PTY 注入
    // interceptor,CCV_PROXY_MODE=1 让它只装 fetch hook 而不再自起 server;wire 捕获本来
    // 就发生在主进程 proxy 的出站 fetch(ANTHROPIC_BASE_URL 指过来),此键保证子进程不双起。
    CCV_PROXY_MODE: '1',
    CCV_LOG_DIR: process.env.CCV_LOG_DIR || LOG_DIR,
    DISABLE_AUTOUPDATER: '1',
    EDITOR: `${process.execPath} ${editorScript}`,
    VISUAL: `${process.execPath} ${editorScript}`,
    CCV_EDITOR_PORT: String(port),
  };
  // 与 PTY 同款剥离(pty-manager.js:250-256):内部短路开关与 server 专属模式标记不外泄。
  delete childEnv.CCV_SKIP_THINKING_DISPLAY;
  delete childEnv.CCV_WORKSPACE_MODE;
  delete childEnv.CCV_ELECTRON_MULTITAB;

  // 用户参数映射到 SDK options：--model/-c/-r/--fork-session 提升为 SDK 原生 option
  // （resume-pin 语义也需要它们），其余参数经 extraArgs 原样透传给 CLI 子进程。
  // 不再静默丢弃任何参数。
  const sdkArgs = splitSdkLaunchArgs(settingsMerge.args);
  if (sdkArgs.pickerResume) {
    console.warn('[CC Viewer] SDK mode: bare -r (interactive session picker) is not supported headless — starting a fresh session. Use -r <sessionId> to resume a specific session.');
  }

  // 初始化 SDK 会话
  // claudeExecutable 走与 PTY 相同的解析优先级(configured → codefuse → native → PATH → npm)。
  // 缺了它 SDK 会从 PATH 解析 claude,在装有 agent-security headless guard 的机器上
  // 会挑到一个 spawn 即被 SIGKILL 的二进制(PTY 交互式终端不在其拦截范围,headless 正中)。
  let sdkClaudeSelection = null;
  try {
    sdkClaudeSelection = assertUsableClaudeSelection(resolvePreferredClaudeSelection());
  } catch (err) {
    console.error(`[CC Viewer] ${err.message}`);
    process.exit(1);
  }
  const sdkClaudePath = sdkClaudeSelection?.path || null;
  if (sdkClaudePath) {
    process.env.CCV_CLAUDE_EXECUTABLE = sdkClaudePath;
    console.log(`[CC Viewer] SDK mode: claude executable → ${sdkClaudePath} (${sdkClaudeSelection.source})`);
  } else {
    console.warn('[CC Viewer] SDK mode: no claude executable resolved — SDK will fall back to PATH/builtin discovery.');
  }
  // 观测面走与 PTY 相同的 wire 通路(SDK 子进程流量经 ANTHROPIC_BASE_URL 到 ccv proxy →
  // fetch hook → v2 transcript → SSE),sdk-manager 不再另接 v2/streaming 注入。
  const { runWaterfallHook } = await import('./server/lib/plugin-loader.js');
  sdkManager.initSdkSession(workingDir, basename(workingDir), {
    broadcastWs: (msg) => serverMod.broadcastWsMessage(msg),
    permissionMode,
    env: childEnv,
    settings: JSON.parse(settingsMerge.settingsJson),
    model: sdkArgs.model,
    claudeExecutable: sdkClaudePath,
    launchResume: (sdkArgs.continue || sdkArgs.resume || sdkArgs.forkSession)
      ? { continue: sdkArgs.continue, resumeId: sdkArgs.resume, forkSession: sdkArgs.forkSession }
      : null,
    userArgs: sdkArgs.rest,
    runWaterfallHook,
    // Round-3 P0: SDK mode has no Stop hook (ensureHooks() skipped above), so
    // the only place we learn a turn ended is the SDK 'result' message. Forward
    // it to the same SSE channel the Stop hook bridge uses in PTY mode.
    // 包 try/catch + warn：rising-edge flush 假设「下一轮 active 之前 onTurnEnd 已到」，
    // 若 SDK 内部异常吞掉了 result 消息这条信号就丢了 —— 至少打个 warn 让排查时有线索。
    // 显式 typeof 检查：以前用可选链 `?.()` 在 export 缺失时返回 undefined → catch 永远不触发
    // → 「至少 warn」承诺落空，turn-end 静默丢，bug 极难追。
    onTurnEnd: ({ sessionId, ts, cwd }) => {
      if (typeof serverMod.broadcastTurnEnd !== 'function') {
        console.warn('[sdk] serverMod.broadcastTurnEnd is not a function (export missing?); turn-end signal dropped');
        return;
      }
      // Per-workspace (2026-10): forward the session cwd so the server routes the
      // turn_end to THIS workspace's scope (SDK has no Stop-hook POST; without a
      // scope hint every SDK turn-end resolved to the bound project).
      try { serverMod.broadcastTurnEnd(sessionId, ts, null, cwd); }
      catch (err) { console.warn('[sdk] broadcastTurnEnd threw:', err?.message); }
    },
    // Query-level failure (spawn/protocol/iterator) → Web UI. The frame feeds a
    // persistent dialogue row plus a toast; meta (cwd/sessionId/instanceKey, filled by
    // the sdk-manager session closure) routes it to the owning workspace's viewers.
    onQueryError: (message, meta) => serverMod.broadcastWsMessage({ type: 'sdk-error', message, ...(meta || {}) }),
    // Authoritative per-turn loop boundaries (immediate, turn-correlated) — the voice
    // pack / plugin lifecycle complement to the debounced turn_end above.
    onAgentLoopStart: (p) => {
      if (typeof serverMod.broadcastAgentLoopStart !== 'function') {
        console.warn('[sdk] serverMod.broadcastAgentLoopStart is not a function (export missing?); loop-start signal dropped');
        return;
      }
      try { serverMod.broadcastAgentLoopStart(p); }
      catch (err) { console.warn('[sdk] broadcastAgentLoopStart threw:', err?.message); }
    },
    onAgentLoopEnd: (p) => {
      if (typeof serverMod.broadcastAgentLoopEnd !== 'function') {
        console.warn('[sdk] serverMod.broadcastAgentLoopEnd is not a function (export missing?); loop-end signal dropped');
        return;
      }
      try { serverMod.broadcastAgentLoopEnd(p); }
      catch (err) { console.warn('[sdk] broadcastAgentLoopEnd threw:', err?.message); }
    },
  });

  // Per-cwd multi-session (2026-10-12): hand the boot launch config (proxy env, model,
  // permission, executable, user args) to the manager as a process-level template. The
  // workspace-launch route uses it to register a session for a NEW cwd — without it the new
  // session would get no env (bypassing the proxy → no transcript, no per-cwd routing).
  // launchResume is boot-only and deliberately NOT templated.
  sdkManager.setSdkLaunchConfig({
    permissionMode,
    env: childEnv,
    settings: JSON.parse(settingsMerge.settingsJson),
    model: sdkArgs.model,
    userArgs: sdkArgs.rest,
    claudeExecutable: sdkClaudePath,
  });

  // 注册 SDK 回调到 server.js（WS 消息路由用）
  serverMod.setSdkResolveApproval(sdkManager.resolveApproval);
  serverMod.setSdkCancelApproval(sdkManager.cancelApproval);
  serverMod.setSdkAutoCancelApproval(sdkManager.autoCancelApproval);
  serverMod.setSdkSendUserMessage(sdkManager.sendUserMessage);
  serverMod.setSdkForceSendUserMessage(sdkManager.forceSendUserMessage);
  serverMod.setSdkInterruptTurn(sdkManager.interruptTurn);
  serverMod.setSdkRetryTurn(sdkManager.retryInterruptedTurn);
  serverMod.setSdkGetPendingApprovals(sdkManager.getPendingApprovals);
  serverMod.setSdkGetInitSnapshot(sdkManager.getSdkInitSnapshot);
  serverMod.setSdkGetSkillsSnapshot(sdkManager.getSkillsSnapshot);
  serverMod.setSdkGetContextUsageSnapshot(sdkManager.getContextUsageSnapshot);
  serverMod.setSdkGetMcpStatusSnapshot(sdkManager.getMcpStatusSnapshot);
  serverMod.setSdkGetSessionStateSnapshot(sdkManager.getSessionStateSnapshot);
  serverMod.setSdkGetTurnGate(sdkManager.getTurnGate);
  serverMod.setSdkGetSdkTaskSnapshot(sdkManager.getSdkTaskSnapshot);
  // WS attach-stamp coherence: the bound cwd's primary instanceKey, used to cohere a
  // bound-project client's `_ccvViewInstance` during the pre-poll hydration window.
  serverMod.setSdkResolveBoundPrimaryInstanceKey(sdkManager.resolveBoundPrimaryInstanceKey);
  // Busy-queue bubble actions (queue-send-now / queue-remove / queue-clear / replay).
  serverMod.setSdkSendQueuedNow(sdkManager.sendQueuedNow);
  serverMod.setSdkRemoveQueued(sdkManager.removeQueued);
  serverMod.setSdkClearQueued(sdkManager.clearQueued);
  serverMod.setSdkGetQueueSnapshot(sdkManager.getQueueSnapshot);

  // Durable process-level wiring: registered ONCE here so a workspace stop→relaunch
  // (which calls stopSession and clears the mutable callbacks, then re-inits without
  // them) re-adopts the process wiring instead of silently losing every sdk-* frame.
  sdkManager.setSdkProcessWiring({
    onTurnEnd: ({ sessionId, ts, cwd }) => {
      if (typeof serverMod.broadcastTurnEnd !== 'function') return;
      try { serverMod.broadcastTurnEnd(sessionId, ts, null, cwd); }
      catch (err) { console.warn('[sdk] broadcastTurnEnd threw:', err?.message); }
    },
    onQueryError: (message, meta) => serverMod.broadcastWsMessage({ type: 'sdk-error', message, ...(meta || {}) }),
    onAgentLoopStart: (p) => {
      if (typeof serverMod.broadcastAgentLoopStart !== 'function') {
        console.warn('[sdk] serverMod.broadcastAgentLoopStart is not a function (export missing?); loop-start signal dropped');
        return;
      }
      try { serverMod.broadcastAgentLoopStart(p); }
      catch (err) { console.warn('[sdk] broadcastAgentLoopStart threw:', err?.message); }
    },
    onAgentLoopEnd: (p) => {
      if (typeof serverMod.broadcastAgentLoopEnd !== 'function') {
        console.warn('[sdk] serverMod.broadcastAgentLoopEnd is not a function (export missing?); loop-end signal dropped');
        return;
      }
      try { serverMod.broadcastAgentLoopEnd(p); }
      catch (err) { console.warn('[sdk] broadcastAgentLoopEnd threw:', err?.message); }
    },
    broadcastWs: (msg) => serverMod.broadcastWsMessage(msg),
    runWaterfallHook,
  });

  // 自动打开浏览器
  const protocol = serverMod.getProtocol();
  const _cfg = resolveBaseConfig();
  const url = `${protocol}://127.0.0.1:${port}${_cfg.basePath}`;
  const _token = serverMod.getAccessToken();
  // CCV_BASE_URL with a host: auto-open and the External line use the public URL (carrying
  // ccv's own ?token= — without it the default token auth makes the remote link a 403 dead
  // link). No request context here, so the scheme is the explicit value or https by default.
  const externalUrl = externalUrlFromConfig(_cfg, { token: _token });
  const openUrl = externalUrl || url;
  if (!noOpen) {
    try {
      // URL 含 & 在 cmd.exe 下会被当命令分隔符切断 query；用 spawn 数组传参避免 shell interpolation。
      // Win 上 `start` 是 cmd.exe 内置不是 .exe，必须 shell:true；用 spawn + 数组让 Node 自己 escape。
      // 第二个 arg '""' 是 `start` 的 window-title 占位（否则 start 会把 URL 当 title）。
      const { spawn } = await import('node:child_process');
      // Headless/container envs may lack xdg-open/open/start → spawn asynchronously emits an 'error' event,
      // which try/catch cannot catch (it only catches synchronous throws); without a handler the process
      // would crash. Swallow it here as a best-effort fallback.
      let child;
      if (process.platform === 'win32') {
        child = spawn('cmd.exe', ['/c', 'start', '""', openUrl], { stdio: 'ignore', detached: true, windowsHide: true });
      } else {
        const cmd = process.platform === 'darwin' ? 'open' : 'xdg-open';
        child = spawn(cmd, [openUrl], { stdio: 'ignore', detached: true });
      }
      child.on('error', () => {});
      child.unref();
    } catch {}
  }

  console.log(`CC Viewer (SDK mode):`);
  console.log(`  ➜ Local:   ${url}`);
  if (externalUrl) console.log(t('server.startedExternal', { url: externalUrl }));
  const _lanIps = serverMod.getAllLocalIps();
  for (const _ip of _lanIps) {
    console.log(`  ➜ Network: ${protocol}://${_ip}:${port}${_cfg.basePath}?token=${_token}`);
  }
  // 密码登录已启用时,把当前密码打印出来 —— 否则 `ccv --usePassword`(随机密码)在 CLI 模式下
  // 用户无从得知密码(server.js 的密码打印只在非 CLI 模式生效)。空密码=无防护,给出警告。
  const _auth = serverMod.getAuthConfig && serverMod.getAuthConfig();
  if (_auth && _auth.enabled) {
    if (_auth.password === '') console.error(`  ${t('server.passwordEmptyWarn')}`);
    else console.log(`  ${t('server.passwordActive', { password: _auth.password })}`);
  }
  await printMigrationBanner();

  // 注册退出处理（hardened，与 PTY 模式同款三层防御）
  const cleanup = createHardenedCleanup({
    doCleanup: () => {
      sdkManager.stopSession();
      // Reap scratch/resume children (see runCliMode cleanup); idempotent.
      return Promise.all([
        serverMod.stopViewer(),
        import('./server/scratch-pty-manager.js')
          .then(({ killAllScratch }) => killAllScratch())
          .catch((e) => reportSwallowed('cli.cleanup.scratch', e)),
      ]);
    },
  });
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  installWinKeypressFallback({ onInterrupt: cleanup });

  serverMod.setRestartHandler(async (version) => {
    const { launchRestart } = await import('./server/lib/restart.js');
    await launchRestart({ ...ccvLaunch, version, accessToken: serverMod.getAccessToken() });
    setImmediate(cleanup);
  });
}

// === 主逻辑 ===

const args = process.argv.slice(2);
// Immutable launch description for the user-confirmed updater's restart helper.
const ccvLaunch = { args: [...args], cwd: process.cwd(), cliPath: fileURLToPath(import.meta.url) };

// --- CCV 专属参数提取（必须在动态 import 之前） ---
let noOpen = false;

// 提取 --log-dir <path>
const logDirIdx = args.indexOf('--log-dir');
if (logDirIdx !== -1) {
  const logDirVal = args[logDirIdx + 1];
  if (logDirVal && !logDirVal.startsWith('-')) {
    // setLogDir returns false only on a rejected path; comparing LOG_DIR
    // before/after mis-rejected a --log-dir equal to the current default.
    if (!setLogDir(logDirVal)) {
      console.error(`Error: --log-dir path rejected (must be under home directory or /tmp/): ${logDirVal}`);
      process.exit(1);
    }
    args.splice(logDirIdx, 2);
  } else {
    console.error('Error: --log-dir requires a path argument');
    process.exit(1);
  }
}

// 提取 --no-open
const noOpenIdx = args.indexOf('--no-open');
if (noOpenIdx !== -1) {
  noOpen = true;
  args.splice(noOpenIdx, 1);
}
// L7 sandbox: never pop real browser windows from tests (NODE_TEST_CONTEXT) or
// CCV_NO_OPEN=1 environments — single derivation point feeding both run modes.
if (!noOpen && isBrowserOpenSuppressed()) {
  noOpen = true;
}

// Extract --user-name <name>
const userNameIdx = args.indexOf('--user-name');
if (userNameIdx !== -1) {
  const userNameVal = args[userNameIdx + 1];
  if (userNameVal && !userNameVal.startsWith('-')) {
    process.env.CCV_USER_NAME = userNameVal;
    args.splice(userNameIdx, 2);
  } else {
    console.error(t('cli.userNameRequired'));
    process.exit(1);
  }
}

// Extract --user-avatar <path|url>
const userAvatarIdx = args.indexOf('--user-avatar');
if (userAvatarIdx !== -1) {
  const userAvatarVal = args[userAvatarIdx + 1];
  if (userAvatarVal && !userAvatarVal.startsWith('-')) {
    // URLs and data URIs stored as-is; relative paths resolved to absolute immediately
    if (!userAvatarVal.startsWith('http://') && !userAvatarVal.startsWith('https://') &&
        !userAvatarVal.startsWith('data:') && !isAbsolute(userAvatarVal)) {
      process.env.CCV_USER_AVATAR = resolve(process.cwd(), userAvatarVal);
    } else {
      process.env.CCV_USER_AVATAR = userAvatarVal;
    }
    args.splice(userAvatarIdx, 2);
  } else {
    console.error(t('cli.userAvatarRequired'));
    process.exit(1);
  }
}

// Extract --usePassword[=<pwd>] — enable password login at startup.
// Bare form → random 6-char password; =<pwd> form → explicit. server.js resolves
// the final value: explicit > already-persisted > random.
const usePwdIdx = args.findIndex((a) => a === '--usePassword' || a.startsWith('--usePassword='));
if (usePwdIdx !== -1) {
  const arg = args[usePwdIdx];
  process.env.CCV_USE_PASSWORD = '1';
  const eq = arg.indexOf('=');
  if (eq !== -1) {
    const val = arg.slice(eq + 1);
    if (val.length > 0) process.env.CCV_PASSWORD = val;
  }
  args.splice(usePwdIdx, 1);
}

// Extract the IM worker flag — 启动一个独立常驻 IM worker：工作目录 IM_<id>/、绑 127.0.0.1、
// skip-permissions、全局唯一锁。必须在动态 import 之前提取（worker 会在 import server.js 前设 env）。
// 三种形态：
//   --im <id>     → SDK worker（默认；也是旧主进程升级后仍 spawn 的别名）
//   --im-sdk <id> → SDK worker（显式）
//   --im-pty <id> → 隐藏 legacy PTY worker（排障逃生口；会渲染 TUI 确认框，无人值守时可能卡住）
let imPlatform = null;
let imLaunch = 'sdk'; // 'sdk' | 'pty'
{
  const imIdx = args.findIndex((a) => a === '--im' || a === '--im-sdk' || a === '--im-pty');
  if (imIdx !== -1) {
    const val = args[imIdx + 1];
    if (val && !val.startsWith('-')) {
      imPlatform = val;
      imLaunch = args[imIdx] === '--im-pty' ? 'pty' : 'sdk';
      args.splice(imIdx, 2);
    } else {
      console.error(t('cli.imRequiresId'));
      process.exit(1);
    }
  }
}

// ccv 自有命令判断
const isLogger = args.includes('-logger');
const isUninstall = args.includes('--uninstall') || args.includes('-uninstall');
const isHelp = args.includes('--help') || args.includes('-h') || args[0] === 'help';
const isVersion = args.includes('--v') || args.includes('--version') || args.includes('-v');

if (isHelp) {
  console.log(t('cli.help'));
  process.exit(0);
}

if (isVersion) {
  try {
    const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf-8'));
    console.log(`cc-viewer v${pkg.version}`);
  } catch (e) {
    console.error('Failed to read version:', e.message);
  }
  process.exit(0);
}

if (isUninstall) {
  const cliResult = removeCliJsInjection();
  const shellResults = removeShellHook();

  if (cliResult === 'removed' || cliResult === 'clean') {
    console.log(t('cli.uninstall.cliCleaned'));
  } else if (cliResult === 'not_found') {
    // Silent is better for mixed mode uninstall
  } else {
    console.log(t('cli.uninstall.cliFail'));
  }

  if (shellResults.length === 0) {
    console.log(t('cli.uninstall.hookClean', { path: getShellConfigPath() }));
  } else {
    for (const r of shellResults) {
      if (r.status === 'removed') {
        console.log(t('cli.uninstall.hookRemoved', { path: r.file }));
      } else if (r.status === 'corrupt') {
        console.log(t('cli.uninstall.corruptBlock', { file: r.file }));
      } else {
        console.log(t('cli.uninstall.hookFail', { file: r.file, error: r.error }));
      }
    }
  }

  // 清理 settings.json 里的 cc-viewer-managed hooks + 历史 statusLine 残留
  // 一次性 read-modify-write，避免对 settings.json 做两轮 IO。
  try {
    const settingsPath = resolve(getClaudeConfigDir(), 'settings.json');
    if (existsSync(settingsPath)) {
      const settings = JSON.parse(readFileSync(settingsPath, 'utf-8'));
      let mutated = false;

      // 1) 移除所有带 cc-viewer-managed marker 的 hook entry（PreToolUse + Stop）
      //    无此清理 → npm uninstall 后用户 settings.json 仍含 dead path → claude 启动
      //    时每个工具调用都 ENOENT 报错。
      const removed = removeAllManagedHooks(settings);
      if (removed > 0) {
        mutated = true;
        console.log(`Removed ${removed} cc-viewer-managed hook entr${removed === 1 ? 'y' : 'ies'} from settings.json`);
      }

      // 2) 历史 statusLine 残留
      if (settings.statusLine?.command?.includes('ccv-statusline')) {
        delete settings.statusLine;
        mutated = true;
        console.log('Cleaned statusLine config from settings.json');
      }

      if (mutated) {
        writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + '\n');
      }
    }
    const ccvScript = resolve(getClaudeConfigDir(), 'ccv-statusline.sh');
    if (existsSync(ccvScript)) {
      unlinkSync(ccvScript);
      console.log('Removed ccv-statusline.sh');
    }
    // 清理 context-window.json
    const ctxFile = resolve(getClaudeConfigDir(), 'context-window.json');
    if (existsSync(ctxFile)) {
      unlinkSync(ctxFile);
    }
  } catch { }

  // Tombstone: stale hooks in still-open shells background `ccv -logger --self-heal`,
  // which would otherwise re-install everything right after this uninstall.
  try {
    mkdirSync(resolve(getClaudeConfigDir(), 'cc-viewer'), { recursive: true });
    writeFileSync(getUninstallFlagPath(), new Date().toISOString() + '\n');
  } catch { }

  console.log(t('cli.uninstall.reloadShell'));
  console.log(t('cli.uninstall.done'));
  process.exit(0);
}

if (isLogger) {
  // Tombstone check must run before mode detection: a backgrounded self-heal with
  // claude fully uninstalled must exit 0 silently, not emit reportClaudeNotFound noise.
  try {
    const flagPath = getUninstallFlagPath();
    if (existsSync(flagPath)) {
      if (args.includes('--self-heal')) {
        // Explicitly uninstalled — never let a stale hook resurrect the integration
        process.exit(0);
      }
      const ageMs = Date.now() - statSync(flagPath).mtimeMs;
      const GRACE_MS = 10 * 60 * 1000;
      if (ageMs < GRACE_MS && !args.includes('--force')) {
        // Old deployed hooks self-heal via plain `ccv -logger`; a grace period keeps
        // them from wiping a fresh tombstone during the uninstall race window.
        console.log(t('cli.logger.justUninstalled'));
        process.exit(0);
      }
      unlinkSync(flagPath);
    }
  } catch { }

  // 模式选择：有 cli.js 就走 npm 注入模式（pre-2.1.113），没有就走 native proxy
  // 模式（2.1.114+）。单一判据，不再靠 realpath 的启发式。
  const nativePath = resolveNativePath();
  const hasNpm = existsSync(cliPath);
  let mode = 'unknown';
  if (hasNpm) mode = 'npm';
  else if (nativePath) mode = 'native';

  if (mode === 'unknown') {
    reportClaudeNotFound(cliPath);
    process.exit(1);
  }

  if (mode === 'npm') {
    try {
      const cliResult = injectCliJs();
      const shellResult = installShellHook(false);

      if (cliResult === 'exists' && shellResult.status === 'exists') {
        console.log(t('cli.alreadyWorking'));
      } else {
        if (cliResult === 'exists') {
          console.log(t('cli.inject.exists'));
        } else {
          console.log(t('cli.inject.success'));
        }

        if (shellResult.status === 'installed') {
          console.log('All READY!');
        } else if (shellResult.status !== 'exists') {
          console.log(t('cli.hook.fail', { error: shellResult.error }));
        }
      }
      console.log(t('cli.usage.hint'));
    } catch (err) {
      if (err.code === 'ENOENT') {
        console.error(t('cli.inject.notFound', { path: cliPath }));
        console.error(t('cli.inject.notFoundHint'));
      } else {
        console.error(t('cli.inject.fail', { error: err.message }));
      }
      process.exit(1);
    }
  } else {
    // Native Mode
    try {
      console.log('Detected Claude Code Native Install.');
      const shellResult = installShellHook(true);

      if (shellResult.status === 'exists') {
        console.log(t('cli.alreadyWorking'));
      } else if (shellResult.status === 'installed') {
        console.log('Native Hook Installed! All READY!');
      } else {
        console.log(t('cli.hook.fail', { error: shellResult.error }));
      }
      console.log(t('cli.usage.hint'));
    } catch (err) {
      console.error('Failed to install native hook:', err);
      process.exit(1);
    }
  }
  process.exit(0);
}

if (imPlatform) {
  // 独立 IM worker 模式：默认 SDK（无 TTY、无 TUI 确认框）；--im-pty 走 legacy PTY。
  const runIm = imLaunch === 'pty' ? runImMode : runImSdkMode;
  runIm(imPlatform).catch(err => {
    console.error('IM mode error:', err);
    process.exit(1);
  });
} else if (args[0] === 'verify') {
  // wire-v2 S4: dual-write consistency check (docs/refactor/WIRE_FORMAT_V2_PLAN.md S4)
  // Usage: ccv verify <v1-log.jsonl> [more.jsonl ...] — compares each v1 file
  // against its project's v2 session dirs; exit 0 = zero diffs.
  (async () => {
    const files = args.slice(1).filter(a => a.endsWith('.jsonl'));
    if (files.length === 0) {
      console.error('usage: ccv verify <v1-log.jsonl> [more.jsonl ...]');
      process.exit(2);
    }
    const { verifyV1File, renderReport } = await import('./server/lib/v2/verify.js');
    let allOk = true;
    for (const f of files) {
      const report = await verifyV1File(resolve(f));
      console.log(renderReport(report));
      if (!report.ok) allOk = false;
    }
    process.exit(allOk ? 0 : 1);
  })().catch(err => {
    console.error('verify error:', err);
    process.exit(1);
  });
} else if (args[0] === 'convert') {
  // wire-v2 S8: offline v1→v2 migration (docs/refactor/WIRE_FORMAT_V2_PLAN.md S8)
  // Usage: ccv convert <project> [more-projects ...] | ccv convert --all
  //        [--log-dir <dir>] — chronological per project, file-level resume,
  // staging + golden verify + promote. Strictly additive: v1 files untouched.
  (async () => {
    const { convertProject, listConvertibleProjects, QUARANTINE_DIR_NAME } = await import('./server/lib/v2/convert.js');
    const rest = args.slice(1);
    const dirIdx = rest.indexOf('--log-dir');
    let logDir = LOG_DIR;
    if (dirIdx !== -1) {
      logDir = resolve(rest[dirIdx + 1] || '');
      rest.splice(dirIdx, 2);
    }
    const all = rest.includes('--all');
    const projects = all ? listConvertibleProjects(logDir) : rest.filter(a => !a.startsWith('-'));
    if (projects.length === 0) {
      console.error('usage: ccv convert <project> [more-projects ...] | ccv convert --all  [--log-dir <dir>]');
      process.exit(2);
    }
    let allOk = true;
    for (const project of projects) {
      console.error(`converting ${project} (${logDir}) ...`);
      try {
        const state = await convertProject(logDir, project, {
          onProgress: (p) => {
            if (p.phase === 'done') return;
            console.error(`  [${p.phase}] ${p.file} (${p.fileIndex}/${p.filesTotal}) entries=${p.entries} sessions=${p.sessionsConverted} skipped=${p.sessionsSkipped}`);
          },
        });
        const quarantined = state.sessionsQuarantined || 0;
        console.error(`  ${project}: ${state.status} — ${state.sessionsConverted} sessions converted, ${state.sessionsSkipped} skipped${quarantined ? `, ${quarantined} quarantined` : ''}, ${state.entries} entries`);
        if (quarantined > 0) {
          // Non-blocking: the good sessions promoted; only the flagged ones are held.
          console.error(`  WARNING: ${quarantined} session(s) failed golden verify and were held in ${QUARANTINE_DIR_NAME}/ (not promoted). Suspect sessions:`);
          for (const q of state.quarantined || []) {
            console.error(`    - ${q.sessionId}${q.reasons && q.reasons.length ? ` (${q.reasons.slice(0, 5).join(', ')})` : ''}`);
          }
        }
        if (state.status !== 'done') allOk = false;
      } catch (err) {
        console.error(`  ${project}: FAILED — ${err.message}`);
        allOk = false;
      }
    }
    process.exit(allOk ? 0 : 1);
  })().catch(err => {
    console.error('convert error:', err);
    process.exit(1);
  });
} else if (args[0] === 'run') {
  runProxyCommand(args);
} else if (args.includes('-SDK') || args.includes('--sdk')) {
  // SDK 模式（显式 -SDK 切换）
  const claudeArgs = args.filter(a => a !== '-SDK' && a !== '--sdk')
    .map(a => a === '--d' ? '--dangerously-skip-permissions' : a === '--ad' ? '--allow-dangerously-skip-permissions' : a);
  markContinueEnv(claudeArgs);
  runSdkMode(claudeArgs, process.cwd(), noOpen).catch(err => {
    console.error('SDK mode error:', err);
    process.exit(1);
  });
} else {
  // PTY 模式（默认）
  const claudeArgs = args.map(a => a === '--d' ? '--dangerously-skip-permissions' : a === '--ad' ? '--allow-dangerously-skip-permissions' : a);
  markContinueEnv(claudeArgs);
  runCliMode(claudeArgs, process.cwd(), noOpen).catch(err => {
    console.error('CLI mode error:', err);
    process.exit(1);
  });
}
