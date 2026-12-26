import React, { useId, useMemo } from 'react';

// Trusted, bundled avatars only. SVG paint references resolve across the page,
// so each copy needs its own gradients, including during the spinner fade.
export default function InlineAvatarSvg({ as: Tag = 'div', svg, ...props }) {
  const id = useId();
  const html = useMemo(() => ({
    __html: svg.replaceAll('ccv-paint-', `ccv-paint-${id}-`),
  }), [svg, id]);
  return <Tag {...props} dangerouslySetInnerHTML={html} />;
}
