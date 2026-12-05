import { describe, it, before, after } from 'node:test';
import { describeCli } from './_helpers/cli-tier.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, statSync, writeFileSync, mkdirSync, symlinkSync, chmodSync, realpathSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const CLI_PATH = resolve(__dirname, '..', 'cli.js');

/**
 * Helper: run cli.js with given args, return { stdout, stderr, exitCode }.
 * Mirrors cli-extra.test.js — extraction runs, then `--help` exits before boot.
 * LANG=C pins the English locale so assertions are locale-independent
 * (cli-modes.test.js precedent); opts.env can still override.
 */
function runCli(args = [], opts = {}) {
  const env = { CCV_LOG_DIR: 'tmp', ...process.env, LANG: 'C', ...opts.env };
  try {
    const stdout = execFileSync(process.execPath, [CLI_PATH, ...args], {
      encoding: 'utf-8',
      timeout: opts.timeout || 20000,
      env,
      cwd: opts.cwd || __dirname,
    });
    return { stdout, stderr: '', exitCode: 0 };
  } catch (err) {
    return {
      stdout: err.stdout || '',
      stderr: err.stderr || '',
      exitCode: err.status ?? `signal:${err.signal}`,
    };
  }
}

describeCli('cli: --cwd 参数提取', () => {
  let base;

  before(() => {
    base = mkdtempSync(join(tmpdir(), 'ccv-cwd-test-'));
  });

  after(() => {
    rmSync(base, { recursive: true, force: true });
  });

  it('缺少目录参数 → 非 0 退出并提示', () => {
    const r = runCli(['--cwd']);
    assert.notEqual(r.exitCode, 0);
    const out = r.stderr + r.stdout;
    assert.ok(out.includes('--cwd requires a directory argument'), `应提示需要目录参数，实得: ${out}`);
  });

  it('值以 - 开头（被当作 flag）→ 非 0 退出并提示', () => {
    const r = runCli(['--cwd', '--no-open']);
    assert.notEqual(r.exitCode, 0);
    const out = r.stderr + r.stdout;
    assert.ok(out.includes('--cwd requires a directory argument'), `应提示需要目录参数，实得: ${out}`);
  });

  it('不存在的目录会被创建，随后 --help 干净退出', () => {
    const target = join(base, 'fresh-project');
    assert.ok(!existsSync(target), '前置：目录尚不存在');
    const r = runCli(['--cwd', target, '--help'], { cwd: base });
    assert.equal(r.exitCode, 0, `实得: ${r.stderr}`);
    assert.ok(r.stdout.includes('--cwd <dir>'), 'help 应包含 --cwd 说明（证明提取后正常走到 help）');
    assert.ok(statSync(target).isDirectory(), '目录应已被创建');
  });

  it('多级不存在的相对路径会递归创建（相对原 cwd 解析）', () => {
    const target = join(base, 'a', 'b', 'c');
    const r = runCli(['--cwd', 'a/b/c', '--help'], { cwd: base });
    assert.equal(r.exitCode, 0, `实得: ${r.stderr}`);
    assert.ok(statSync(target).isDirectory(), 'a/b/c 应基于原 cwd 递归创建');
  });

  it('已存在的目录直接复用且内容不受影响，--help 干净退出', () => {
    const target = join(base, 'existing');
    mkdirSync(target);
    writeFileSync(join(target, 'sentinel.txt'), 'keep');
    const r = runCli(['--cwd', target, '--help'], { cwd: base });
    assert.equal(r.exitCode, 0, `实得: ${r.stderr}`);
    assert.ok(existsSync(join(target, 'sentinel.txt')), '已有内容应保留（无覆盖式创建）');
  });

  it('路径已存在但不是目录 → 非 0 退出并提示', () => {
    const filePath = join(base, 'a-file');
    writeFileSync(filePath, 'x');
    const r = runCli(['--cwd', filePath, '--help'], { cwd: base });
    assert.notEqual(r.exitCode, 0);
    const out = r.stderr + r.stdout;
    assert.ok(out.includes('not a directory'), `应提示不是目录，实得: ${out}`);
  });

  it('-- 屏障：run -- <tool> --cwd X 不窃取被包装工具的 --cwd', () => {
    const victim = join(base, 'barrier-victim');
    // --cwd 只出现在 -- 之后（属于被包装工具），ccv 不应消费/创建它；
    // echo 容忍被注入的 --settings 前缀，可安全观察透传参数。
    const r = runCli(['run', '--', 'echo', '--cwd', victim], { cwd: base });
    assert.equal(r.exitCode, 0, `实得: ${r.stderr}`);
    assert.ok(!existsSync(victim), '-- 之后的 --cwd 不应被 ccv 消费/创建');
    assert.ok(r.stdout.includes('--cwd'), '被包装工具应原样收到自己的 --cwd');
  });

  it('已有目录权限不被修改（0700 保持 0700）', { skip: process.platform === 'win32' }, () => {
    const target = join(base, 'private-dir');
    mkdirSync(target, { mode: 0o700 });
    const r = runCli(['--cwd', target, '--help'], { cwd: base });
    assert.equal(r.exitCode, 0, `实得: ${r.stderr}`);
    const mode = statSync(target).mode & 0o777;
    assert.equal(mode, 0o700, `目录权限不应被修改，实得: ${mode.toString(8)}`);
  });

  it('文件系统根目录被拒绝', { skip: process.platform === 'win32' }, () => {
    const r = runCli(['--cwd', '/', '--help'], { cwd: base });
    assert.notEqual(r.exitCode, 0);
    const out = r.stderr + r.stdout;
    assert.ok(out.includes('filesystem root'), `应拒绝根目录，实得: ${out}`);
  });

  it('指向 / 的 symlink 在 chdir 后被 canonical 根检查拒绝', { skip: process.platform === 'win32' }, () => {
    const link = join(base, 'root-link');
    symlinkSync('/', link);
    const r = runCli(['--cwd', link, '--help'], { cwd: base });
    assert.notEqual(r.exitCode, 0, 'symlink 到 / 应被拒绝（chdir 后 canonical cwd 是 /）');
    const out = r.stderr + r.stdout;
    assert.ok(out.includes('filesystem root'), `应拒绝 symlink 根，实得: ${out}`);
  });

  it('--cwd 落在不可写目录里 → cli.cwdFailed 报错退出', {
    skip: process.platform === 'win32' || process.getuid?.() === 0,
  }, () => {
    const locked = join(base, 'locked');
    mkdirSync(locked, { mode: 0o555 });
    try {
      const r = runCli(['--cwd', join(locked, 'child'), '--help'], { cwd: base });
      assert.notEqual(r.exitCode, 0, 'EACCES 时 mkdir 应失败');
      const out = r.stderr + r.stdout;
      assert.ok(out.includes('cannot create or enter'), `应提示创建/进入失败，实得: ${out}`);
    } finally {
      chmodSync(locked, 0o755);
    }
  });

  it('--cwd=dir（等号形式）不被识别、静默透传', () => {
    // 记录当前行为：等号形式被原样转发给下游（claude 不认识 --cwd → 大概率报错），
    // ccv 自身不会创建目录。后续支持等号形式时需改为「目录被创建 + 正常退出」。
    const eq = join(base, 'eq-form');
    const r = runCli([`--cwd=${eq}`, '--help'], { cwd: base });
    assert.equal(r.exitCode, 0, `实得: ${r.stderr}`);
    assert.ok(!existsSync(eq), '等号形式的目录不应被创建');
  });

  it('run 模式：chdir 先于 dispatch，fake claude 在目标 cwd 下运行并继承 PWD', { skip: process.platform === 'win32' }, () => {
    const root = mkdtempSync(join(tmpdir(), 'ccv-cwd-run-'));
    const bin = join(root, 'bin');
    const gnm = join(root, 'gnm');
    const pkg = join(gnm, '@anthropic-ai', 'claude-code');
    const home = join(root, 'home');
    mkdirSync(bin, { recursive: true });
    mkdirSync(pkg, { recursive: true });
    mkdirSync(home, { recursive: true });

    // fake claude（npm 形态 cli.js）：打印 cwd/PWD/argv 后立即退出。
    // runProxyCommand 对 npm 形态会把 cmd 换成 node + npmCliEntry，因此脚本收到
    // `--settings <json>` 前缀；它只输出 process.cwd() 与 env.PWD，两者是真实进程
    // 状态，不受注入参数影响。macOS 的 /var → /private/var 前缀使 process.cwd()
    // （realpath 后）与字面 target 不同，所以断言用 realpathSync 的 canonical 形式。
    const fakeClaude = join(pkg, 'cli.js');
    writeFileSync(fakeClaude, '#!/usr/bin/env node\nconsole.log(`CWD=${process.cwd()}|PWD=${process.env.PWD}`);\n');

    // fake npm：`npm root -g` → 自建 global node_modules（resolveNpmClaudePath 命中 fake）。
    const fakeNpm = join(bin, 'npm');
    writeFileSync(fakeNpm, `#!/bin/sh\necho "${gnm}"\n`);
    chmodSync(fakeNpm, 0o755);

    // fake claude shim：resolveNativePath 的 `which claude` 在受限 PATH 命中；realpath
    // 经 bin/claude → 无 .js/.cjs 后缀 → 视为 native，但 resolveNpmClaudePath 的 npm
    // 候选（.js）优先级更高，保证 fake 被选中。
    const fakeClaudeShim = join(bin, 'claude');
    writeFileSync(fakeClaudeShim, `#!/bin/sh\nexec "${process.execPath}" "${fakeClaude}" "$@"\n`);
    chmodSync(fakeClaudeShim, 0o755);

    const env = {
      ...process.env,
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: home,
      CLAUDE_CONFIG_DIR: join(home, '.claude'),
      CCV_LOG_DIR: 'tmp',
      LANG: 'C',
      CCV_HOST: '127.0.0.1',
      CCV_START_PORT: '18700',
      CCV_MAX_PORT: '18703',
    };
    const target = join(root, 'run-target');
    const r = spawnSync(process.execPath, [CLI_PATH, '--cwd', target, 'run', '--', 'claude'], {
      encoding: 'utf-8', timeout: 40000, env, cwd: base,
    });
    const out = (r.stdout || '') + (r.stderr || '');
    assert.equal(r.status, 0, `run 应干净退出，实得 status=${r.status} sig=${r.signal}:\n${out.slice(-400)}`);
    const realTarget = realpathSync(target);
    assert.ok(out.includes(`CWD=${realTarget}`), `fake claude 的 process.cwd() 应为 --cwd 目标(realpath):\n${out.slice(-400)}`);
    assert.ok(out.includes(`PWD=${target}`), `子进程 PWD 应为 chdir 的字面 target(shell 逻辑 cwd):\n${out.slice(-400)}`);
  });

  it('~/ 前缀展开为 home 下的子目录', () => {
    const home = mkdtempSync(join(tmpdir(), 'ccv-cwd-home-'));
    try {
      const r = runCli(['--cwd', '~/proj', '--help'], { cwd: base, env: { HOME: home } });
      assert.equal(r.exitCode, 0, `实得: ${r.stderr}`);
      assert.ok(statSync(join(home, 'proj')).isDirectory(), '~/proj 应在 HOME 下创建');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('裸 ~ 不会创建字面 ~ 目录（展开为 HOME 或不创建 ./~）', () => {
    const home = mkdtempSync(join(tmpdir(), 'ccv-cwd-home-'));
    try {
      runCli(['--cwd', '~', '--help'], { cwd: base, env: { HOME: home } });
      assert.ok(!existsSync(join(base, '~')), '不应在原目录创建字面 ~ 目录');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  // 端到端 chdir（server 绑定到 --cwd 目标）由 /tmp 冒烟覆盖：
  // `ccv --cwd proj1 --no-open` 后 GET /api/project-dir 返回目标目录。
  // ccv run 会给任意命令注入 --settings，node/sh/pwd/env 均拒绝该 flag，
  // 无法在 run 子进程里直接探测 process.cwd()，故不在此断言。
});
