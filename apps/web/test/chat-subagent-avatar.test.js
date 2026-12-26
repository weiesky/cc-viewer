import './_shims/register.mjs';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveAgentIdentity, subAgentAvatarKey, subAgentChatLabel } from '../src/utils/activeAgents.js';

const { getSubAgentAvatar, getTeammateAvatar } = await import('../src/utils/teammateAvatars.js');
const chat = readFileSync(new URL('../src/components/chat/ChatMessage.jsx', import.meta.url), 'utf8');

describe('Subagent portraits', () => {
  it('matches the card by spawn id across title and language changes', () => {
    const key = subAgentAvatarKey('spawn-7');
    const bubble = getSubAgentAvatar('sub', key);
    for (const description of ['Search files', '规划任务']) {
      const row = resolveAgentIdentity({ kind: 'subagent', taskId: 'task-1', toolUseId: 'spawn-7', description });
      assert.deepEqual(getSubAgentAvatar(row.avatarType, row.key, { animated: false }), bubble);
    }
    assert.equal(bubble.color, 'var(--bg-sub-avatar)');
    assert.equal(bubble.monochrome, true);
    assert.equal(getTeammateAvatar('worker').monochrome, undefined);
  });

  it('uses all four general robots and keeps the id-less fallback stable', () => {
    const robots = new Set(Array.from({ length: 16 }, (_, i) => getSubAgentAvatar('sub', subAgentAvatarKey(i)).svg));
    assert.deepEqual(robots, new Set(['relay', 'terminal', 'forge', 'orbit'].map(x => '__ccv_asset_stub__:' + x + '.svg')));
    assert.equal(getSubAgentAvatar().svg, '__ccv_asset_stub__:relay.svg');
  });

  it('keeps specialist silhouettes stable and only recognizes exact legacy labels', () => {
    for (const type of ['Search', 'Explore', 'Plan']) {
      const label = 'SubAgent:' + type;
      const expected = '__ccv_asset_stub__:' + (type === 'Plan' ? 'plan' : 'search') + '.svg';
      const { avatarType } = subAgentChatLabel(null, label);
      assert.equal(getSubAgentAvatar(avatarType, 'sa:1').svg, expected);
      assert.equal(getSubAgentAvatar(avatarType, 'sa:2').svg, expected);
    }
    assert.equal(subAgentChatLabel(null, 'SubAgent: Search files').avatarType, 'sub');
    assert.equal(subAgentChatLabel({ subagentType: 'General' }, 'SubAgent:Plan').avatarType, 'sub');
  });

  it('routes both chat shells through the shared resolver and invalidates stale portraits', () => {
    assert.equal((chat.match(/this\._getSubAgentPortrait\(\)/g) || []).length, 2);
    assert.ok(chat.includes('getTeammateAvatar(this.props.label, { animated })'));
    assert.ok(chat.includes('getSubAgentAvatar(type, subAgentTaskId && subAgentAvatarKey(subAgentTaskId), { animated })'));
    assert.ok(chat.includes('p.avatarType !== n.avatarType'));
    assert.ok(chat.includes('p.subAgentTaskId !== n.subAgentTaskId'));
  });
});
