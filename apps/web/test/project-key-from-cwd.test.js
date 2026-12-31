/**
 * project-key-from-cwd.test.js — behavior tests for the shared client mirror of the
 * server's projectKeyForCwd (packages/app/server/lib/system-prompt-snapshots.js).
 * Locks the sanitize rules both sides rely on for frame routing.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { projectKeyFromCwd, projectDisplayName } from '../src/utils/projectKeyFromCwd.js';

describe('projectKeyFromCwd', () => {
  it('takes the basename and keeps ASCII word chars/dots/dashes', () => {
    assert.equal(projectKeyFromCwd('/a/b/my-proj_1.2'), 'my-proj_1.2');
    assert.equal(projectKeyFromCwd('/Users/sky/cc-viewer'), 'cc-viewer');
  });

  it('preserves names for display and keys lossy names by their full path', () => {
    assert.equal(projectDisplayName('/a/工作区/'), '工作区');
    assert.equal(projectDisplayName('/a/测试 v2.0_4.4'), '测试 v2.0_4.4');
    assert.equal(projectKeyFromCwd('/a/工作区'), 'ws-d4e079caf933fa5b');
    assert.equal(projectKeyFromCwd('/a/工作区/'), projectKeyFromCwd('/a/工作区'));
    const paths = ['/a/工作区', '/a/测试区', '/b/工作区', '/a/___', '/a/foo bar', '/a/foo_bar', '/a/foo!bar'];
    assert.equal(new Set(paths.map(projectKeyFromCwd)).size, paths.length);
  });

  it('recognizes Windows paths but preserves literal backslashes on POSIX', () => {
    assert.equal(projectKeyFromCwd('C:\\dev\\my proj'), projectKeyFromCwd('c:/DEV/My Proj/'));
    assert.equal(projectDisplayName('C:\\dev\\项目'), '项目');
    assert.equal(projectDisplayName('/a/foo\\bar'), 'foo\\bar');
  });

  it('degenerates empty / all-dots to _ (no path traversal)', () => {
    assert.equal(projectKeyFromCwd('/a/...'), '_');
    assert.equal(projectKeyFromCwd('/a/.'), '_');
  });

  it('returns empty string for non-string / empty input', () => {
    assert.equal(projectKeyFromCwd(''), '');
    assert.equal(projectKeyFromCwd(null), '');
    assert.equal(projectKeyFromCwd(undefined), '');
    assert.equal(projectKeyFromCwd(42), '');
  });
});

it('reserves generated names for keys while keeping bare route keys stable', () => {
  const key = projectKeyFromCwd('/work/项目甲');
  assert.notEqual(projectKeyFromCwd('/elsewhere/' + key), key);
  assert.equal(projectKeyFromCwd(key), key);
  assert.equal(projectKeyFromCwd('/work//./项目甲'), key);
});
