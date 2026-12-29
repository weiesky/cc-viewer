import assert from 'node:assert/strict';
import { it } from 'node:test';
import { startModelAvatarReplay } from '../src/utils/modelAvatarCycle.js';

function cssAvatar(...timings) {
  return {
    querySelector: () => null,
    getAnimations: ({ subtree }) => {
      assert.equal(subtree, true);
      return timings.map(([duration, iterations = Infinity]) => ({
        effect: { getTiming: () => ({ duration, iterations }) },
      }));
    },
  };
}

it('uses one SMIL cycle in milliseconds for Claude', () => {
  const svg = { querySelector: () => ({ getSimpleDuration: () => 0.72 }) };
  assert.equal(startModelAvatarReplay(svg), 720);
});

it('plays one gesture without stopping at the entrance or waiting for every variation', () => {
  assert.equal(startModelAvatarReplay(cssAvatar([4000], [12000])), 4000);
});

it('seeks all Bailing tracks to the fold for one random eye and finishes after logo re-entry', () => {
  const tracks = cssAvatar([384, 1], [6322], ...Array(5).fill([31610])).getAnimations({ subtree: true });
  for (const eye of tracks.slice(2)) eye.animationName = 'ccv-bailing-iris';
  const svg = { querySelector: () => null, getAnimations: () => tracks };
  for (let slot = 0; slot < 5; slot++) {
    const duration = startModelAvatarReplay(svg, () => (slot + 0.5) / 5);
    assert.equal(duration, 3762);
    for (const track of tracks) {
      assert.equal(track.currentTime, slot * 6322 + 2560);
      assert.equal(track.currentTime + duration, (slot + 1) * 6322);
    }
  }
});

it('returns to the static logo when CSS animations are disabled', () => {
  assert.equal(startModelAvatarReplay(cssAvatar()), 0);
});
