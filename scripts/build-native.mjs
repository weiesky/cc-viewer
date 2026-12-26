// Maintainer-only build. End users never run Cargo or install scripts.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const crate = join(root, 'native', 'ccv-index');
const platform = process.platform + '-' + process.arch;
const targetDir = resolve(process.env.CARGO_TARGET_DIR || join(crate, 'target'));
const exe = process.platform === 'win32' ? 'ccv-index.exe' : 'ccv-index';
const output = join(root, 'packages/app/native', platform, exe);
if (!['darwin-arm64', 'darwin-x64', 'win32-x64', 'linux-x64'].includes(platform)) {
  throw Error('Unsupported native build platform: ' + platform);
}
execFileSync('cargo', ['build', '--manifest-path', join(crate, 'Cargo.toml'),
  '--release', '--locked', '--target-dir', targetDir], { stdio: 'inherit' });
mkdirSync(dirname(output), { recursive: true });
copyFileSync(join(targetDir, 'release', exe), output);
chmodSync(output, 0o755);
console.log('Staged:', output);
