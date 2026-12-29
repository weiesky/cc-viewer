// Read the mounted asset so browser-specific fallback animations use their
// own timing. Claude uses SMIL, while the other animated logos use CSS.
export function startModelAvatarReplay(svg, random = Math.random) {
  const smil = svg.querySelector('animate');
  if (smil) return smil.getSimpleDuration() * 1000;

  // GLM and Bailing alternate gestures across a longer loop. One gesture
  // lasts one short cycle, excluding one-off effects like Bailing's reveal.
  const animations = svg.getAnimations({ subtree: true });
  let cycle = Infinity;
  for (const animation of animations) {
    const { iterations, duration } = animation.effect.getTiming();
    if (iterations === Infinity && duration > 0) cycle = Math.min(cycle, duration);
  }
  if (!Number.isFinite(cycle)) return 0;

  const eyes = animations.filter(a => a.animationName === 'ccv-bailing-iris');
  if (!eyes.length) return cycle;

  // song.svg starts folding at 46.686175% of the swirl, offset by -391.5ms.
  // Seek every track together so the initial reveal is already over and the
  // selected eye closes just before the next logo sweeps back into view.
  const foldStart = 2560;
  const slot = Math.floor(random() * eyes.length);
  for (const animation of animations) animation.currentTime = slot * cycle + foldStart;
  return cycle - foldStart;
}
