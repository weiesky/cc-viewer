// pi-guard.test.js — Pi 工具名大小写归一化 + evaluateImDeny 委派 + fail-closed 护栏。
//
// 核心风险：Pi 用小写工具名（bash/read/edit/write/...），im-deny 按 PascalCase 精确分发。
// 不归一化则全部 deny 规则静默失效（含 rm -rf）。本文件钉住映射表、路径归一化、
// codemode/tool_search 硬拒、MCP 危险模式拒、未知工具默认拒、powershell 拒、求值异常 fail-closed。
//
// 用真实 evaluateImDeny（im-deny 是纯函数，无 mock 需要）。cwd 用临时目录作 Pi 会话工作目录。
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const tmpDir = mkdtempSync(join(tmpdir(), 'ccv-piguard-test-'));
process.env.CCV_LOG_DIR = mkdtempSync(join(tmpdir(), 'ccv-piguard-log-'));

const { createPiGuard } = await import('../server/lib/im/pi-guard.js');

// 捕获 pi.on('tool_call') 注册的 handler，逐个用例驱动。
function makePi() {
  const handlers = {};
  return {
    on(event, fn) { handlers[event] = fn; },
    call(toolName, input) { return handlers.tool_call({ toolName, input }); },
  };
}

let workDir;
before(() => { workDir = tmpDir; });
after(() => {
  rmSync(tmpDir, { recursive: true, force: true });
  rmSync(process.env.CCV_LOG_DIR, { recursive: true, force: true });
});

describe('pi-guard: tool-name normalization → evaluateImDeny', () => {
  it('bash → Bash：rm -rf ~ 命中 deny', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    const r = pi.call('bash', { command: 'rm -rf ~' });
    assert.equal(r?.block, true, 'rm -rf ~ must be blocked after bash→Bash normalization');
  });

  it('bash → Bash：安全命令（ls）放行', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    const r = pi.call('bash', { command: 'ls -la' });
    assert.equal(r, undefined, 'safe command passes (handler returns undefined = allow)');
  });

  it('read → Read：读凭证目录（~/.ssh）命中 deny', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    const r = pi.call('read', { path: '~/.ssh/id_rsa' });
    assert.equal(r?.block, true, 'reading ~/.ssh must be blocked after read→Read + ~ expansion');
  });

  it('read → Read：@ 前缀剥离（Pi stripAtPrefix 语义）', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    const r = pi.call('read', { path: '@/etc/passwd' });
    // 不依赖具体规则命中，只验证不抛错且返回一个确定结果（@ 被剥离后走正常路径归一化）。
    assert.ok(r === undefined || typeof r?.block === 'boolean');
  });

  it('write/edit 走 Write/Edit 规则：写凭证路径命中 deny', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    const r = pi.call('write', { path: '~/.aws/credentials', content: 'x' });
    assert.equal(r?.block, true, 'writing ~/.aws/credentials must be blocked');
  });
});

describe('pi-guard: hard denies + default policy', () => {
  it('codemode 无条件拒（无静态审计）', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    const r = pi.call('codemode', { code: 'anything' });
    assert.equal(r?.block, true);
    assert.match(r.reason, /codemode/i);
  });

  it('tool_search 无条件拒', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    assert.equal(pi.call('tool_search', {})?.block, true);
  });

  it('powershell 拒（Bash regex 不覆盖 PowerShell 语法）', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    const r = pi.call('powershell', { command: 'Get-ChildItem' });
    assert.equal(r?.block, true);
    assert.match(r.reason, /powershell/i);
  });

  it('未知工具名默认拒（guard 是唯一执行层）', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    const r = pi.call('some_unknown_tool', {});
    assert.equal(r?.block, true);
    assert.match(r.reason, /unknown tool/i);
  });

  it('MCP 危险 server 名拒（mcp__bash__*）', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    assert.equal(pi.call('mcp__bash__run', {})?.block, true);
  });

  it('MCP 危险 tool 名拒（mcp__fs__exec）', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    assert.equal(pi.call('mcp__fs__exec', {})?.block, true);
  });

  it('MCP 非危险工具放行（mcp__weather__lookup）', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    assert.equal(pi.call('mcp__weather__lookup', {}), undefined);
  });
});

describe('pi-guard: MCP allowlist + resource tools + path checks', () => {
  it('resource 工具显式拒（list_mcp_resources / read_mcp_resource 等绕过 mcp__ 前缀）', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    assert.equal(pi.call('list_mcp_resources', {})?.block, true);
    assert.equal(pi.call('list_mcp_resource_templates', {})?.block, true);
    assert.equal(pi.call('read_mcp_resource', {})?.block, true);
  });

  it('无 mcpToolAllowlist → 非危险 MCP 工具按现状放行（parity）', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi); // no allowlist
    assert.equal(pi.call('mcp__weather__lookup', {}), undefined);
  });

  it('有 allowlist：未列出的 server → 拒', () => {
    const pi = makePi();
    createPiGuard({ workDir, mcpToolAllowlist: { gh: null } })(pi);
    assert.equal(pi.call('mcp__weather__lookup', {})?.block, true, 'server "weather" not in allowlist');
    assert.equal(pi.call('mcp__gh__anything', {}), undefined, 'server "gh" listed (null = unrestricted)');
  });

  it('有 allowlist：server 的工具白名单外的 tool → 拒；白名单内 → 放行', () => {
    const pi = makePi();
    createPiGuard({ workDir, mcpToolAllowlist: { gh: ['search_issues', 'get_issue'] } })(pi);
    assert.equal(pi.call('mcp__gh__delete_repo', {})?.block, true, 'tool not in the server allowlist');
    assert.equal(pi.call('mcp__gh__search_issues', {}), undefined, 'listed tool allowed');
  });

  it('路径类 MCP 输入经路径 deny（file_path:~/.ssh/id_rsa → 拒）', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi); // no allowlist — path check still applies
    assert.equal(pi.call('mcp__fs__read', { file_path: '~/.ssh/id_rsa' })?.block, true, 'credential path denied via MCP path input');
    assert.equal(pi.call('mcp__fs__read', { file_path: '/tmp/ok.txt' }), undefined, 'benign path allowed');
  });
});

describe('pi-guard: fail-closed', () => {
  it('求值异常 → block（fail-closed，不静默放行）', () => {
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    // 传一个会让归一化路径抛错的输入（input 为带 getter 抛错的 input）。
    const badInput = {};
    Object.defineProperty(badInput, 'path', { get() { throw new Error('boom'); } });
    const r = pi.call('read', badInput);
    assert.equal(r?.block, true, 'evaluation error must fail closed');
    assert.match(r.reason, /fail-closed|evaluation error/i);
  });
});

// F8 (guard side): pi-guard pre-resolves a tool path via realish (deepest-existing-ancestor, incl.
// dangling symlinks) before evaluateImDeny. A write THROUGH a dangling symlink that POINTS at a
// vault-named file must be denied even though the written path itself is brand new and differently
// named. This is discriminating: with a plain realpathSync-or-passthrough the resolution fails
// (dangling) and the bare-name vault check on the unresolved path misses. (win32: symlink needs
// elevated privileges, so skip.)
describe('pi-guard: F8 dangling-symlink path resolution', { skip: process.platform === 'win32' }, () => {
  it('write via a dangling symlink to a vault file → deny', async () => {
    const { symlinkSync } = await import('node:fs');
    const vaultDir = join(workDir, 'vault');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(vaultDir, { recursive: true });
    // The symlink's TARGET is a brand-new path whose basename is a vault file name.
    const linkPath = join(workDir, 'out-link'); // differently-named, does not exist
    symlinkSync(join(vaultDir, 'credentials.json'), linkPath, 'file'); // dangling (target missing)
    const pi = makePi();
    createPiGuard({ workDir })(pi);
    const r = pi.call('write', { path: linkPath, content: '{}' });
    assert.equal(r?.block, true, 'write through a dangling symlink to a vault file must be blocked');
  });
});
