// Build all three variants from the same paths and timeline. Only the waiting
// indicator uses paint servers, so avatars inherit the theme even mid-turn.
export function bailingAvatars(svgLoading) {
  const svgAnimated = svgLoading
    .replace('data-palette="color"', 'data-palette="mono"')
    .replace(/<defs>[\s\S]*?<\/defs>/, '')
    .replace(/\s+style="--ccv-bailing-red:[^"]+"/, '')
    .replace(/fill="url\(#ccv-paint-[\w-]+\)"/g, 'fill="currentColor"');

  // Strip the iris and animation selectors so a live copy on the same page
  // cannot animate the resting logo in a completed message.
  const svg = svgAnimated
    .replace(/<style>[\s\S]*?(?=<g class="ccv-bailing-vortex">)/, '')
    .replace(/ class="ccv-bailing[^"]*"/g, '');

  return { svgLoading, svgAnimated, svg };
}
