// HTTP headers cannot transport arbitrary UTF-8. Keep ordinary absolute paths
// readable and use a tagged value that cannot be confused with an absolute cwd.
const PREFIX = 'b64.';

export function encodeProjectDir(cwd) {
  if (!cwd) return '';
  if (/^[\x20-\x7e]+$/.test(cwd) && cwd.trim() === cwd && !cwd.startsWith(PREFIX)) return cwd;
  return PREFIX + Buffer.from(cwd, 'utf8').toString('base64url');
}

export function decodeProjectDir(value) {
  if (typeof value !== 'string') return '';
  if (!value.startsWith(PREFIX)) return value;
  const encoded = value.slice(PREFIX.length);
  const cwd = Buffer.from(encoded, 'base64url').toString('utf8');
  return Buffer.from(cwd).toString('base64url') === encoded && !cwd.includes('\0') ? cwd : '';
}
