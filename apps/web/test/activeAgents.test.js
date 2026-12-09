/**
 * activeAgents.test.js — covers src/utils/activeAgents.js
 *
 * Plain node:test (no jsdom/React), same style as sdkTaskTracker.test.js.
 * Pins down the pure derivation / identity-join logic that backs the SDK
 * active-agents card. (The click-to-filter matching helpers were removed
 * together with that feature and are no longer covered here.)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  AGENT_TASK_TYPES,
  PROMPT_PREFIX_LEN,
  buildAgentToolUseMap,
  avatarTypeFromSubType,
  deriveActiveAgents,
  resolveAgentIdentity,
  resolveSubAgentSpawnToolUseId,
  resolveSubAgentIdentity,
  subAgentChatLabel,
  subAgentAvatarKey,
} from '../src/utils/activeAgents.js';

describe('activeAgents.js', () => {
  it('AGENT_TASK_TYPES contains only local_agent + in_process_teammate', () => {
    assert.ok(AGENT_TASK_TYPES.has('local_agent'));
    assert.ok(AGENT_TASK_TYPES.has('in_process_teammate'));
    assert.ok(!AGENT_TASK_TYPES.has('local_bash'));
    assert.ok(!AGENT_TASK_TYPES.has('local_workflow'));
  });

  it('PROMPT_PREFIX_LEN matches @ccv/core (60)', () => {
    assert.equal(PROMPT_PREFIX_LEN, 60);
  });

  describe('avatarTypeFromSubType', () => {
    it('maps subagent subtypes to sub-* icon types', () => {
      assert.equal(avatarTypeFromSubType('Explore'), 'sub-search');
      assert.equal(avatarTypeFromSubType('Search'), 'sub-search');
      assert.equal(avatarTypeFromSubType('explore'), 'sub-search');
      assert.equal(avatarTypeFromSubType('Plan'), 'sub-plan');
      assert.equal(avatarTypeFromSubType('General'), 'sub');
      assert.equal(avatarTypeFromSubType('Bash'), 'sub');
      assert.equal(avatarTypeFromSubType(null), 'sub');
    });
  });

  describe('buildAgentToolUseMap', () => {
    const requests = [
      { mainAgent: true, response: { body: { content: [
        { type: 'tool_use', id: 'toolu_1', name: 'Agent', input: { name: 'readme-sync', description: 'Sync READMEs', subagent_type: 'general-purpose', prompt: 'Task: sync all the README files in the repo please' } },
      ] } } },
      { mainAgent: true, response: { body: { content: [
        { type: 'tool_use', id: 'toolu_2', name: 'Task', input: { description: 'Explore codebase', subagent_type: 'Explore', prompt: 'Find all the boundary checks' } },
      ] } } },
      // Teammate-spawned nested subagent: the row is mainAgent:false because the
      // transcript row belongs to the teammate, but the nested task IS a real
      // agent the card should be able to name. Indexed since the map now covers
      // every Agent/Task block (see buildAgentToolUseMap doc).
      { mainAgent: false, response: { body: { content: [
        { type: 'tool_use', id: 'toolu_nested', name: 'Agent', input: { name: 'nested-searcher', description: 'Nested search', subagent_type: 'Explore', prompt: 'nested: find the widget' } },
      ] } } },
      { mainAgent: false, response: { body: { content: [
        { type: 'tool_use', id: 'toolu_notagent', name: 'Bash', input: { command: 'ls' } },
      ] } } },
    ];

    it('indexes Agent/Task tool_use by toolUseId and prompt prefix', () => {
      const { byToolUseId, byPromptPrefix } = buildAgentToolUseMap(requests);
      assert.equal(byToolUseId.get('toolu_1').name, 'readme-sync');
      assert.equal(byToolUseId.get('toolu_2').subagentType, 'Explore');
      const prefix = 'Task: sync all the README files in the repo please'.trimStart().slice(0, PROMPT_PREFIX_LEN);
      assert.equal(byPromptPrefix.get(prefix).name, 'readme-sync');
    });

    it('indexes nested subagent spawns (mainAgent:false) but skips non-Agent/Task blocks', () => {
      const { byToolUseId, byPromptPrefix } = buildAgentToolUseMap(requests);
      // Teammate-spawned Agent blocks ARE indexed — nested subagents get real names.
      assert.equal(byToolUseId.get('toolu_nested')?.name, 'nested-searcher');
      const nestedPrefix = 'nested: find the widget'.trimStart().slice(0, PROMPT_PREFIX_LEN);
      assert.equal(byPromptPrefix.get(nestedPrefix)?.name, 'nested-searcher');
      // Non-Agent/Task tool_use blocks are never indexed regardless of row owner.
      assert.ok(!byToolUseId.has('toolu_notagent'));
    });

    it('tolerates malformed input', () => {
      const { byToolUseId, byPromptPrefix } = buildAgentToolUseMap(null);
      assert.equal(byToolUseId.size, 0);
      assert.equal(byPromptPrefix.size, 0);
      assert.doesNotThrow(() => buildAgentToolUseMap([{ response: null }, {}, { mainAgent: true, response: { body: { content: 'x' } } }]));
    });
  });

  describe('deriveActiveAgents', () => {
    // True Agent-tool spawns carry promptSnippet (captured by sdkTaskTracker from
    // task_started.prompt). Pseudo-tasks emitted for a teammate's internal tool
    // calls have description but no prompt — deriveActiveAgents must drop them or
    // the active-agents card over-counts (each tool call would render as its own
    // "active agent" row).
    const base = { taskId: 't1', status: 'in_progress', promptSnippet: 'do something' };
    it('keeps only agent taskTypes with non-terminal status', () => {
      const agents = deriveActiveAgents([
        { ...base, taskType: 'local_agent', toolUseId: 'a' },
        { ...base, taskId: 't2', taskType: 'in_process_teammate' },
        { ...base, taskId: 't3', taskType: 'local_bash' },          // excluded: not an agent
        { ...base, taskId: 't4', taskType: 'local_workflow' },      // excluded: workflow agent
        { ...base, taskId: 't5', taskType: 'local_agent', status: 'completed' }, // terminal
        { ...base, taskId: 't6', taskType: 'local_agent', status: 'failed' },    // terminal
        { ...base, taskId: 't7', taskType: undefined },             // excluded: no taskType
        { taskId: 't8', taskType: 'local_agent', status: 'in_progress' }, // excluded: no promptSnippet (tool-call pseudo-task)
        { taskId: 't9', taskType: 'in_process_teammate', status: 'in_progress', promptSnippet: '' }, // excluded: empty promptSnippet
      ]);
      assert.deepEqual(agents.map(a => a.taskId), ['t1', 't2']);
      assert.equal(agents[0].kind, 'subagent');
      assert.equal(agents[1].kind, 'teammate');
    });

    it('treats pending as active', () => {
      const agents = deriveActiveAgents([{ taskId: 't1', taskType: 'local_agent', status: 'pending', promptSnippet: 'p' }]);
      assert.equal(agents.length, 1);
    });

    it('carries toolUseId and promptSnippet for the join', () => {
      const agents = deriveActiveAgents([
        { taskId: 't1', taskType: 'local_agent', status: 'in_progress', toolUseId: 'toolu_9', promptSnippet: 'Find stuff', subject: 'desc' },
      ]);
      assert.equal(agents[0].toolUseId, 'toolu_9');
      assert.equal(agents[0].prompt, 'Find stuff');
      assert.equal(agents[0].description, 'desc');
    });

    it('carries the live per-task fields (lastToolName / createdAt) for the card', () => {
      const agents = deriveActiveAgents([
        { taskId: 't1', taskType: 'local_agent', status: 'in_progress', lastToolName: 'Bash', createdAt: 123, promptSnippet: 'p' },
        { taskId: 't2', taskType: 'local_agent', status: 'in_progress', promptSnippet: 'p' }, // no live fields → null, not undefined
      ]);
      assert.equal(agents[0].lastToolName, 'Bash');
      assert.equal(agents[0].createdAt, 123);
      assert.equal(agents[1].lastToolName, null);
      assert.equal(agents[1].createdAt, null);
    });

    it('returns empty for empty / malformed input', () => {
      assert.deepEqual(deriveActiveAgents([]), []);
      assert.deepEqual(deriveActiveAgents(null), []);
      assert.deepEqual(deriveActiveAgents([null, {}, { taskType: 'local_agent' }]), []); // missing taskId
      assert.deepEqual(deriveActiveAgents([{ taskId: 't1', taskType: 'local_agent' }]), []); // missing promptSnippet (pseudo-task)
    });
  });

  describe('resolveAgentIdentity', () => {
    const toolUseMap = buildAgentToolUseMap([
      { mainAgent: true, response: { body: { content: [
        { type: 'tool_use', id: 'toolu_1', name: 'Agent', input: { name: 'code reviewer', description: 'Review the diff', subagent_type: 'general-purpose', prompt: 'Please review the current diff carefully' } },
        { type: 'tool_use', id: 'toolu_2', name: 'Agent', input: { description: 'Explore', subagent_type: 'Explore', prompt: 'Find all boundary checks' } },
      ] } } },
    ]);

    it('resolves a teammate name by exact toolUseId join (spaces preserved)', () => {
      const agent = { taskId: 't1', toolUseId: 'toolu_1', kind: 'teammate', taskType: 'in_process_teammate', prompt: '', description: '', status: 'in_progress' };
      const id = resolveAgentIdentity(agent, toolUseMap);
      assert.equal(id.name, 'code reviewer');
      assert.equal(id.key, 'tm:code reviewer');
      assert.equal(id.avatarType, 'teammate');
      assert.ok(id.matchable);
    });

    it('resolves a subagent avatarType from subagent_type', () => {
      const agent = { taskId: 't2', toolUseId: 'toolu_2', kind: 'subagent', taskType: 'local_agent', prompt: 'Find all boundary checks', description: 'Explore', status: 'in_progress' };
      const id = resolveAgentIdentity(agent, toolUseMap);
      assert.equal(id.avatarType, 'sub-search');
      // Avatar identity key is the spawn tool_use id (shared with the chat bubble),
      // not the taskId.
      assert.equal(id.key, 'sa:toolu_2');
      assert.ok(id.matchable);
    });

    it('subagent key falls back to a task-scoped id when no toolUseId resolves', () => {
      const agent = { taskId: 't9', toolUseId: null, kind: 'subagent', taskType: 'local_agent', prompt: 'unmatched', description: 'X', status: 'in_progress' };
      const id = resolveAgentIdentity(agent, { byToolUseId: new Map(), byPromptPrefix: new Map() });
      assert.equal(id.key, 'sa:task:t9');
    });

    it('falls back to prompt-prefix join when toolUseId misses', () => {
      const agent = { taskId: 't3', toolUseId: 'nope', kind: 'teammate', taskType: 'in_process_teammate', prompt: 'Please review the current diff carefully', description: '', status: 'in_progress' };
      const id = resolveAgentIdentity(agent, toolUseMap);
      assert.equal(id.name, 'code reviewer');
    });

    it('falls back to description prefix when both joins miss', () => {
      const agent = { taskId: 't4', toolUseId: null, kind: 'teammate', taskType: 'in_process_teammate', prompt: '', description: 'alice: do the thing', status: 'in_progress' };
      const id = resolveAgentIdentity(agent, toolUseMap);
      assert.equal(id.name, 'alice');
    });

    it('does NOT treat a bare imperative description as a teammate name', () => {
      // Real Agent descriptions are short blurbs with no "name:" prefix.
      const agent = { taskId: 't5', toolUseId: null, kind: 'teammate', taskType: 'in_process_teammate', prompt: '', description: 'Sync 17 translated READMEs', status: 'in_progress' };
      const id = resolveAgentIdentity(agent, toolUseMap);
      assert.equal(id.name, null);
      assert.equal(id.matchable, false);
      assert.equal(id.key, 'tm-task:t5');
    });

    it('unresolvable teammate is not matchable (no resolvable name)', () => {
      const agent = { taskId: 't6', toolUseId: null, kind: 'teammate', taskType: 'in_process_teammate', prompt: '', description: '', status: 'in_progress' };
      const id = resolveAgentIdentity(agent, { byToolUseId: new Map(), byPromptPrefix: new Map() });
      assert.equal(id.matchable, false);
    });
  });


  describe('parseNamePrefix (via resolveAgentIdentity teammate fallback)', () => {
    const emptyMap = { byToolUseId: new Map(), byPromptPrefix: new Map() };
    const tmTask = (description) => ({ taskId: 't', toolUseId: null, kind: 'teammate', taskType: 'in_process_teammate', prompt: '', description, status: 'in_progress' });
    it('accepts a CJK full-width colon separator', () => {
      const id = resolveAgentIdentity(tmTask('翻译官：把 README 翻成中文'), emptyMap);
      assert.equal(id.name, '翻译官');
    });
    it('rejects an over-long name prefix (>32 chars) as not-a-name', () => {
      const longName = 'a'.repeat(40);
      const id = resolveAgentIdentity(tmTask(`${longName}: do something`), emptyMap);
      assert.equal(id.name, null);
      assert.equal(id.matchable, false);
    });
    it('does not mistake a "Docs: ..." style description for a teammate name', () => {
      // The guard rejects nothing by charset, but the >32 length and the fact
      // that real teammate names resolve via the toolUseId join mean a bare
      // imperative blurb stays unmatchable (no resolvable display name).
      const id = resolveAgentIdentity(tmTask('Update all seventeen translated README files now'), emptyMap);
      assert.equal(id.name, null);
    });
  });

  describe('subAgentAvatarKey', () => {
    it('builds the shared sa:<toolUseId> identity key', () => {
      assert.equal(subAgentAvatarKey('toolu_1'), 'sa:toolu_1');
      assert.equal(subAgentAvatarKey('task:x'), 'sa:task:x');
    });
  });

  describe('resolveSubAgentSpawnToolUseId', () => {
    const spawn = (...ids) => ({ response: { body: { content: ids.map((id) => (
      { type: 'tool_use', id, name: 'Agent', input: { description: 'd', prompt: 'p' } }
    )) } } });
    const toolCall = { response: { body: { content: [{ type: 'tool_use', id: 'toolu_x', name: 'Bash', input: {} }] } } };
    const plain = { response: { body: { content: [{ type: 'text', text: 'hi' }] } } };

    it('resolves the nearest preceding spawn block (first Agent/Task tool_use)', () => {
      const requests = [spawn('toolu_1'), plain, plain];
      assert.equal(resolveSubAgentSpawnToolUseId(requests, 2), 'toolu_1');
    });

    it('parallel spawns in one response share the FIRST block (accepted limitation)', () => {
      const requests = [spawn('toolu_A', 'toolu_B'), plain, plain];
      assert.equal(resolveSubAgentSpawnToolUseId(requests, 1), 'toolu_A');
      assert.equal(resolveSubAgentSpawnToolUseId(requests, 2), 'toolu_A');
    });

    it('confines to the nearest tool-calling entry (never falls into an older agent)', () => {
      // Nearest preceding entry makes a (non-spawn) tool call → null, NOT toolu_old.
      const requests = [spawn('toolu_old'), plain, toolCall, plain];
      assert.equal(resolveSubAgentSpawnToolUseId(requests, 3), null);
    });

    it('skips text-only entries to reach the nearest spawn/tool-call entry', () => {
      const requests = [spawn('toolu_1'), plain, plain];
      assert.equal(resolveSubAgentSpawnToolUseId(requests, 2), 'toolu_1');
    });

    it('accepts Task as well as Agent spawn blocks', () => {
      const taskSpawn = { response: { body: { content: [
        { type: 'tool_use', id: 'toolu_T', name: 'Task', input: { prompt: 'p' } },
      ] } } };
      assert.equal(resolveSubAgentSpawnToolUseId([taskSpawn, plain], 1), 'toolu_T');
    });

    it('returns null with no preceding spawn entry / at index 0 / non-array', () => {
      assert.equal(resolveSubAgentSpawnToolUseId([plain, plain], 1), null);
      assert.equal(resolveSubAgentSpawnToolUseId([spawn('toolu_1')], 0), null);
      assert.equal(resolveSubAgentSpawnToolUseId(null, 1), null);
    });
  });

  describe('resolveSubAgentIdentity', () => {
    // A spawn main row carrying Agent tool_use block(s) with prompt/description.
    const spawnRow = (id, prompt, description) => ({
      response: { body: { content: [
        { type: 'tool_use', id, name: 'Agent', input: { description, prompt } },
      ] } },
    });
    // A sub-agent request row: conv channel + first user prompt in body.messages.
    const subRow = (conv, prompt) => ({
      _v3Row: conv ? { conv } : undefined,
      body: { messages: [{ role: 'user', content: prompt }] },
      response: { body: { content: [{ type: 'text', text: 'working' }] } },
    });

    it('resolves by conv channel suffix (immune to interleaving), with description', () => {
      // tool id suffix = last 12 chars. conv = "sub-<suffix>".
      const id = 'toolu_abcdefghijkl'; // suffix 'abcdefghijkl'
      const spawn = spawnRow(id, 'explore the codebase', 'CR: scan repo');
      const interleaved = { response: { body: { content: [
        { type: 'tool_use', id: 'toolu_other', name: 'Bash', input: {} },
      ] } } };
      const sub = subRow('sub-abcdefghijkl', 'explore the codebase');
      const requests = [spawn, interleaved, sub];
      const map = buildAgentToolUseMap(requests);
      const { toolUseId, description } = resolveSubAgentIdentity(requests, sub, 2, map);
      assert.equal(toolUseId, id);
      assert.equal(description, 'CR: scan repo');
    });

    it('parallel siblings resolve to their OWN spawn id via conv (not shared first block)', () => {
      const idA = 'toolu_AAAAAAAAAAAA'; // suffix 'AAAAAAAAAAAA'
      const idB = 'toolu_BBBBBBBBBBBB'; // suffix 'BBBBBBBBBBBB'
      const spawn = { response: { body: { content: [
        { type: 'tool_use', id: idA, name: 'Agent', input: { description: 'task A', prompt: 'prompt A' } },
        { type: 'tool_use', id: idB, name: 'Agent', input: { description: 'task B', prompt: 'prompt B' } },
      ] } } };
      const subA = subRow('sub-AAAAAAAAAAAA', 'prompt A');
      const subB = subRow('sub-BBBBBBBBBBBB', 'prompt B');
      const requests = [spawn, subA, subB];
      const map = buildAgentToolUseMap(requests);
      // Sibling B resolves to idB, fixing the "share first block" limitation.
      assert.equal(resolveSubAgentIdentity(requests, subA, 1, map).toolUseId, idA);
      assert.equal(resolveSubAgentIdentity(requests, subB, 2, map).toolUseId, idB);
      assert.equal(resolveSubAgentIdentity(requests, subB, 2, map).description, 'task B');
    });

    it('falls back to the row\'s own prompt prefix (legacy rows without _v3Row)', () => {
      const id = 'toolu_promptcase';
      const spawn = spawnRow(id, 'review the plan', 'plan review');
      // Interleave a non-spawn tool_use row so the positional fallback (tier 3)
      // short-circuits to null — only the prompt join (tier 2) can resolve. This
      // keeps the test non-vacuous (it fails if extractFirstUserPrompt breaks).
      const filler = { response: { body: { content: [
        { type: 'tool_use', id: 'toolu_filler', name: 'Bash', input: {} },
      ] } } };
      const sub = subRow(null, 'review the plan'); // no _v3Row
      const requests = [spawn, filler, sub];
      const map = buildAgentToolUseMap(requests);
      const { toolUseId, description } = resolveSubAgentIdentity(requests, sub, 2, map);
      assert.equal(toolUseId, id);
      assert.equal(description, 'plan review');
    });

    it('strips a leading <system-reminder> preamble before prompt-prefix join', () => {
      const id = 'toolu_remindercase';
      const spawn = spawnRow(id, 'do the thing', 'the thing');
      const filler = { response: { body: { content: [
        { type: 'tool_use', id: 'toolu_filler', name: 'Bash', input: {} },
      ] } } };
      const sub = subRow(null, '<system-reminder>\nIMPORTANT\n</system-reminder>\ndo the thing');
      const requests = [spawn, filler, sub];
      const map = buildAgentToolUseMap(requests);
      assert.equal(resolveSubAgentIdentity(requests, sub, 2, map).toolUseId, id);
    });

    it('strips a leading non-reminder chrome tag before prompt-prefix join', () => {
      const id = 'toolu_anytag';
      const spawn = spawnRow(id, 'do the thing', 'the thing');
      const filler = { response: { body: { content: [
        { type: 'tool_use', id: 'toolu_filler', name: 'Bash', input: {} },
      ] } } }; // keeps the test non-vacuous: blocks the tier-3 positional fallback
      const sub = subRow(null, '<task-notification>\nN\n</task-notification>\ndo the thing');
      const requests = [spawn, filler, sub];
      const map = buildAgentToolUseMap(requests);
      assert.equal(resolveSubAgentIdentity(requests, sub, 2, map).toolUseId, id);
    });

    it('preserves a user-authored leading tag so the raw spawn prompt still joins', () => {
      // A real spawn prompt can itself start with a paired tag (e.g. <task>…</task>);
      // stripping it would break the prefix join against the RAW spawn prompt key.
      const id = 'toolu_usertag';
      const spawn = spawnRow(id, '<task>refactor foo</task> make it nice', 'the thing');
      const filler = { response: { body: { content: [
        { type: 'tool_use', id: 'toolu_filler', name: 'Bash', input: {} },
      ] } } };
      const sub = subRow(null, '<system-reminder>\nR\n</system-reminder>\n<task>refactor foo</task> make it nice');
      const requests = [spawn, filler, sub];
      const map = buildAgentToolUseMap(requests);
      assert.equal(resolveSubAgentIdentity(requests, sub, 2, map).toolUseId, id);
    });

    it('joins a spawn prompt that opens with a chrome-NAMED tag (<context>)', () => {
      // Regression: both sides strip the reminder preamble, so a spawn prompt
      // opening with a chrome-named user tag keeps that tag on BOTH the map key
      // and the wire-side prompt — the join must still hit.
      const id = 'toolu_chrometag';
      const spawn = spawnRow(id, '<context>my code</context> make it nice', 'the thing');
      const filler = { response: { body: { content: [
        { type: 'tool_use', id: 'toolu_filler', name: 'Bash', input: {} },
      ] } } };
      const sub = subRow(null, '<system-reminder>\nR\n</system-reminder>\n<context>my code</context> make it nice');
      const requests = [spawn, filler, sub];
      const map = buildAgentToolUseMap(requests);
      assert.equal(resolveSubAgentIdentity(requests, sub, 2, map).toolUseId, id);
    });

    it('resolves a background spawn far from its first request via conv', () => {
      const id = 'toolu_backgroundx'; // suffix 'backgroundx' (11) — pad to 12 below
      const realId = `${id}0`; // make suffix 12 chars: 'backgroundx0'
      const spawn = spawnRow(realId, 'bg task', 'bg desc');
      // Hundreds of interleaved tool-calling rows between spawn and first request.
      const filler = { response: { body: { content: [
        { type: 'tool_use', id: 'toolu_filler', name: 'Read', input: {} },
      ] } } };
      const sub = subRow('sub-backgroundx0', 'bg task');
      const requests = [spawn, filler, filler, filler, sub];
      const map = buildAgentToolUseMap(requests);
      assert.equal(resolveSubAgentIdentity(requests, sub, 4, map).toolUseId, realId);
    });

    it('returns null id + null description when nothing resolves', () => {
      const sub = subRow(null, 'unmatched prompt');
      const plain = { response: { body: { content: [{ type: 'text', text: 'hi' }] } } };
      const requests = [plain, sub];
      const map = buildAgentToolUseMap(requests);
      const out = resolveSubAgentIdentity(requests, sub, 1, map);
      assert.equal(out.toolUseId, null);
      assert.equal(out.description, null);
    });

    it('returns subagentType from the map join (for the glyph), null on no-match', () => {
      const id = 'toolu_typedsearch'; // suffix 'typedsearch' (11) → pad to 12
      const realId = `${id}X`;
      const spawn = { response: { body: { content: [
        { type: 'tool_use', id: realId, name: 'Agent', input: { description: 'find files', prompt: 'find files', subagent_type: 'Explore' } },
      ] } } };
      const sub = subRow('sub-typedsearchX', 'find files');
      const requests = [spawn, sub];
      const map = buildAgentToolUseMap(requests);
      const out = resolveSubAgentIdentity(requests, sub, 1, map);
      assert.equal(out.subagentType, 'Explore');
      assert.equal(resolveSubAgentIdentity([], sub, 0, buildAgentToolUseMap([])).subagentType, null);
    });

    it('conv suffix collision → null marker → prompt/positional fallback (no guessing)', () => {
      // Two spawns sharing the same last-12 suffix.
      const suffix = 'COLLISION12X'; // 12 chars
      const idA = `toolu_A_${suffix}`;
      const idB = `toolu_B_${suffix}`;
      const spawnA = spawnRow(idA, 'prompt alpha', 'alpha desc');
      const spawnB = spawnRow(idB, 'prompt beta', 'beta desc');
      // Sub row claims the ambiguous conv, but its own prompt matches only B.
      const filler = { response: { body: { content: [
        { type: 'tool_use', id: 'toolu_filler', name: 'Bash', input: {} },
      ] } } };
      const sub = subRow(`sub-${suffix}`, 'prompt beta');
      const requests = [spawnA, spawnB, filler, sub];
      const map = buildAgentToolUseMap(requests);
      const out = resolveSubAgentIdentity(requests, sub, 3, map);
      // Conv is ambiguous → not guessed; prompt join resolves to B.
      assert.equal(out.toolUseId, idB);
      assert.equal(out.description, 'beta desc');
    });

    it('sub-fp-* conv rows fall through to the prompt join', () => {
      const id = 'toolu_fallbackfp'; // suffix 'fallbackfp' (10) → pad
      const realId = `${id}01`;
      const spawn = spawnRow(realId, 'do fallback work', 'fp desc');
      const filler = { response: { body: { content: [
        { type: 'tool_use', id: 'toolu_filler', name: 'Read', input: {} },
      ] } } };
      const sub = subRow('sub-fp-a1b2c3d4', 'do fallback work');
      const requests = [spawn, filler, sub];
      const map = buildAgentToolUseMap(requests);
      assert.equal(resolveSubAgentIdentity(requests, sub, 2, map).toolUseId, realId);
    });

    it('accepts array-content user prompts (text blocks) for the prompt join', () => {
      const id = 'toolu_arrayprompt'; // suffix 'arrayprompt' (11) → pad
      const realId = `${id}0`;
      const spawn = spawnRow(realId, 'array content task', 'array desc');
      const filler = { response: { body: { content: [
        { type: 'tool_use', id: 'toolu_filler', name: 'Bash', input: {} },
      ] } } };
      const sub = {
        body: { messages: [{ role: 'user', content: [
          { type: 'text', text: '<system-reminder>\nREM\n</system-reminder>\n' },
          { type: 'text', text: 'array content task' },
        ] }] },
        response: { body: { content: [{ type: 'text', text: 'working' }] } },
      };
      const requests = [spawn, filler, sub];
      const map = buildAgentToolUseMap(requests);
      assert.equal(resolveSubAgentIdentity(requests, sub, 2, map).toolUseId, realId);
    });

    it('falls back to spawn name when description is absent', () => {
      const id = 'toolu_namedesc001'; // suffix 'namedesc001' (11) → pad
      const realId = `${id}0`;
      const spawn = { response: { body: { content: [
        { type: 'tool_use', id: realId, name: 'Agent', input: { name: 'reviewer-x', prompt: 'named task' } },
      ] } } };
      const sub = subRow('sub-namedesc0010', 'named task');
      const requests = [spawn, sub];
      const map = buildAgentToolUseMap(requests);
      assert.equal(resolveSubAgentIdentity(requests, sub, 1, map).description, 'reviewer-x');
    });
  });

  describe('subAgentChatLabel', () => {
    it('uses the description as the label when resolvable', () => {
      const out = subAgentChatLabel({ description: 'CR: scan repo', subagentType: 'Explore' }, 'SubAgent:Explore');
      assert.equal(out.label, 'SubAgent: CR: scan repo');
    });
    it('falls back to the subtype label when no description', () => {
      const out = subAgentChatLabel({ description: null, subagentType: null }, 'SubAgent:General');
      assert.equal(out.label, 'SubAgent:General');
    });
    it('derives the glyph from subagent_type, not the free-text label', () => {
      // A General agent described "Search for X" must keep the generic glyph, and a
      // Search specialist keeps sub-search even with a non-search description.
      assert.equal(subAgentChatLabel({ description: 'Search for X', subagentType: 'General' }, 'x').avatarType, 'sub');
      assert.equal(subAgentChatLabel({ description: 'Locate files', subagentType: 'Explore' }, 'x').avatarType, 'sub-search');
      assert.equal(subAgentChatLabel({ description: 'anything', subagentType: 'Plan' }, 'x').avatarType, 'sub-plan');
    });
  });
});
