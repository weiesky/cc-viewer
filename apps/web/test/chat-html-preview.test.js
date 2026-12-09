import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(ROOT, path), 'utf-8');

// Chat file clicks must reuse the file browser's per-type dispatch. Every kind
// except HTML already flows through FileContentView's self-dispatch; HTML is the
// one branch the chat path was missing (it was forced into the CodeMirror text
// viewer). These assertions lock the html -> HtmlPreviewModal wiring on both the
// desktop ChatView and the mobile explorer.
describe('chat HTML preview wiring', () => {
  it('routes chat-opened HTML files to HtmlPreviewModal on desktop', () => {
    const chat = read('src/components/chat/ChatView.jsx');
    assert.ok(chat.includes("import HtmlPreviewModal from '../common/HtmlPreviewModal'"));
    assert.ok(chat.includes("getPreviewKind(resolved) === 'html'"));
    assert.ok(chat.includes('htmlPreviewFile'));
    assert.ok(chat.includes('<HtmlPreviewModal'));
    // The iframe needs the view scope to build /api/file-raw/view/<project>/<instance>/.
    const modal = chat.slice(chat.indexOf('<HtmlPreviewModal'));
    assert.ok(modal.includes('project={this.props.viewProject || this.props.projectName}'));
    assert.ok(modal.includes('instance={this.props.viewInstance}'));
  });

  it('dispatches HTML at render time in the mobile explorer', () => {
    const mobile = read('src/components/mobile/MobileFileExplorer.jsx');
    assert.ok(mobile.includes("import HtmlPreviewModal from '../common/HtmlPreviewModal'"));
    assert.ok(mobile.includes("import { getPreviewKind } from '../../utils/previewKind.js'"));
    assert.ok(mobile.includes("getPreviewKind(currentFile) === 'html'"));
    assert.ok(mobile.includes('<HtmlPreviewModal'));
  });
});
