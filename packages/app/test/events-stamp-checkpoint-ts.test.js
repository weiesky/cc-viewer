// events-stamp-checkpoint-ts.test.js — source anchor for the /events ts-seed wiring.
//
// The positional ts seed is only produced when the /events cold-load routes pass
// `stampCheckpointTs: true` into the readers. Deleting those two lines silently disables the
// whole folded-prompt-nav fix (all seed tests would still pass — they call the readers directly),
// so this anchor pins the production wiring: legacy/v2 via streamRawEntriesAsync and the v3 cold
// bundle via readV2ColdBundle. No runtime fixture is needed; this is a wiring guard, not a
// behavior test (the reader-level behavior is covered by v2-checkpoint-ts-seed / v2-meta-rows-seed).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const EVENTS_SRC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../server/routes/events.js'), 'utf8');

describe('events.js ts-seed wiring (stampCheckpointTs)', () => {
  it('both /events cold-load readers opt into stamping the positional ts seed', () => {
    // The /events cold-load paths must pass stampCheckpointTs:true into BOTH readers — the
    // legacy/v2 streamRawEntriesAsync AND the default-on v3 readV2ColdBundle. Deleting either
    // line silently disables the folded-prompt-nav fix on that wire (all seed tests would still
    // pass — they call the readers directly, not via the /events route).
    const stamps = EVENTS_SRC.match(/stampCheckpointTs: true/g) || [];
    assert.ok(stamps.length >= 2, `expected ≥2 stampCheckpointTs:true wirings, got ${stamps.length}`);
    assert.ok(EVENTS_SRC.includes('streamRawEntriesAsync'), 'legacy/v2 cold-load reader present');
    assert.ok(EVENTS_SRC.includes('readV2ColdBundle'), 'v3 cold-bundle reader present');
  });

  it('streamRawEntriesAsync cold-load opts carry stampCheckpointTs:true', () => {
    // The legacy/v2 reader: opts object (after the callback) must stamp the window-start checkpoint.
    assert.match(EVENTS_SRC, /stampCheckpointTs: true,[\s\S]{0,120}?onScan:/,
      'legacy/v2 streamRawEntriesAsync opts must include stampCheckpointTs:true before onScan');
  });

  it('readV2ColdBundle opts carry stampCheckpointTs:true', () => {
    // The v3 cold bundle opts must stamp the window's first mainAgent row.
    assert.match(EVENTS_SRC, /readV2ColdBundle\(src, \{[\s\S]{0,400}?stampCheckpointTs: true/,
      'v3 readV2ColdBundle opts must include stampCheckpointTs:true');
  });
});
