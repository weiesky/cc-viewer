/**
 * chat-subagent-avatar.test.js — source contract for the SDK sub-agent chat
 * avatar alignment with the active-agents card.
 *
 * readFileSync source contracts (no JSX transform/jsdom), same policy as
 * active-agents-bar.test.js. In --sdk mode a sub-agent bubble must render the
 * SAME teammate-portrait the floating card shows — both hash `sa:<taskId>`.
 * Each assertion pins a specific mutation:
 *   1. drop the sdkMode && subAgentTaskId portrait branch (bubbles revert to glyphs)
 *   2. hash something other than `sa:${subAgentTaskId}` (colors diverge from the card)
 *   3. forget the new props in shouldComponentUpdate (avatar never re-renders)
 *   4. forget to include sdk subagent rows in the avatar animation post-pass
 *      (every historic sdk subagent animates on refresh)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CHATMESSAGE = readFileSync(join(__dirname, '..', 'src', 'components', 'chat', 'ChatMessage.jsx'), 'utf-8');
const POSTPASS = readFileSync(join(__dirname, '..', 'src', 'utils', 'avatarAnimationPostPass.js'), 'utf-8');

describe('SDK sub-agent chat avatar (portrait aligned with the card)', () => {
  it('subagent shells route sdk rows with a spawn tool_use id through the teammate portrait pipeline', () => {
    // One shared resolver feeds both sub-agent shells.
    assert.ok(CHATMESSAGE.includes('_getSubAgentPortrait()'), 'shared portrait resolver exists');
    assert.ok(/this\.props\.sdkMode && this\.props\.subAgentTaskId/.test(CHATMESSAGE),
      'sdkMode + resolved spawn tool_use id gate the subagent portrait');
    assert.ok(CHATMESSAGE.includes('getTeammateAvatar(subAgentAvatarKey(this.props.subAgentTaskId)'),
      'subagent portrait hashes the SAME shared `sa:<toolUseId>` key the card uses');
    assert.ok(CHATMESSAGE.includes("getTeammateAvatar(this.props.label, { animated }"),
      'teammate rows still hash their label/name');
  });

  it('both sub-agent shells use the shared resolver (no drift between branches)', () => {
    // _renderSubAgentShell and renderSubAgentMessage must not diverge.
    const uses = CHATMESSAGE.match(/_getSubAgentPortrait\(\)/g) || [];
    assert.ok(uses.length >= 3, `resolver used by definition + both shells (found ${uses.length})`);
    assert.ok(CHATMESSAGE.includes('getSvgAvatar(this._getSubAvatarType())'),
      'glyph fallback preserved for non-sdk / unresolved rows');
  });

  it('shouldComponentUpdate watches the new avatar identity props', () => {
    assert.ok(CHATMESSAGE.includes('p.sdkMode !== n.sdkMode'), 'sdkMode compared');
    assert.ok(CHATMESSAGE.includes('p.subAgentTaskId !== n.subAgentTaskId'), 'subAgentTaskId compared');
  });

  it('sdk subagent portrait rows are animation-managed by the post-pass', () => {
    assert.ok(POSTPASS.includes('props.sdkMode && props.subAgentTaskId'),
      'isTeammateAvatarItem includes sdk subagent portrait rows');
  });
});
