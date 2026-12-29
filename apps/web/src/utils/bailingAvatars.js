// Keep the logo paths and their gradients. Remove the iris and animation
// classes so a live copy cannot animate resting avatars on the same page.
export function bailingAvatars(svgAnimated) {
  const svg = svgAnimated
    .replace(/<radialGradient id="ccv-paint-iris-red"[\s\S]*?<\/radialGradient>/, '')
    .replace(/<style>[\s\S]*?(?=<g class="ccv-bailing-logo )/, '')
    .replace(/ class="ccv-bailing[^"]*"/g, cls => cls.includes('ccv-bailing-logo') ? ' class="ccv-bailing-logo"' : '');

  return { svgLoading: svgAnimated, svgAnimated, svg };
}
