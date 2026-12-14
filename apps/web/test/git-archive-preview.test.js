/**
 * Git 变更面板点击压缩包 → 走 ArchivePreview(而非无意义的 git 文本 diff)的源码契约测试。
 *
 * 桌面端:ChatView 的 GitChanges onFileClick 用 opensInFileViewer 白名单,
 *   archive 命中后 currentFile=resolvedPath → FileContentView 懒加载 ArchivePreview。
 * 移动端:MobileGitDiff 对 archive 短路 /api/git-diff 拉取并直接渲染 FileContentView。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(ROOT, path), 'utf-8');

describe('git changes panel opens archives in the archive preview', () => {
  it('desktop: archive is on the opensInFileViewer whitelist used by GitChanges onFileClick', () => {
    const previewKind = read('src/utils/previewKind.js');
    assert.ok(previewKind.includes("kind === 'archive'"), 'opensInFileViewer must include archive');
    const chatView = read('src/components/chat/ChatView.jsx');
    assert.ok(chatView.includes('opensInFileViewer(getPreviewKind(resolvedPath))'));
    assert.ok(chatView.includes('this.setState({ currentGitDiff: null, currentFile: resolvedPath })'),
      'a whitelisted kind must open the file viewer (currentFile), not the diff');
  });

  it('mobile: MobileGitDiff short-circuits the git-diff fetch and renders FileContentView for archives', () => {
    const mobile = read('src/components/mobile/MobileGitDiff.jsx');
    // Detects the archive via the shared preview-kind classifier.
    assert.ok(mobile.includes("getPreviewKind(diffDisplayPath) === 'archive'"));
    // The diff fetch effect must bail for archives (declared AFTER isArchive to avoid TDZ).
    assert.ok(mobile.includes('if (!selectedFile || !selectedRepo || isArchive)'));
    assert.ok(mobile.includes('[selectedFile, selectedRepo, project, isArchive]'));
    // Renders the PC file viewer (which lazy-loads ArchivePreview) in place of the diff.
    assert.ok(mobile.includes("import FileContentView from '../files/FileContentView'"));
    assert.ok(mobile.includes('<FileContentView filePath={diffDisplayPath}'));
  });

  it('mobile: isArchive is derived after diffDisplayPath (no use-before-declare)', () => {
    const mobile = read('src/components/mobile/MobileGitDiff.jsx');
    const pathIdx = mobile.indexOf('const diffDisplayPath =');
    const archiveIdx = mobile.indexOf('const isArchive =');
    const effectIdx = mobile.indexOf('[selectedFile, selectedRepo, project, isArchive]');
    assert.ok(pathIdx > 0 && archiveIdx > pathIdx, 'isArchive must come after diffDisplayPath');
    assert.ok(effectIdx > archiveIdx, 'the diff effect must come after both declarations');
  });
});
