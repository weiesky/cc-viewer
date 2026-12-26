import React, { useState } from 'react';
import { getFallbackAvatar } from '../../utils/teammateAvatars';
import styles from './PortraitAvatar.module.css';

export default function PortraitAvatar({ portrait, className, animated = true, alt }) {
  return (
    <span
      role={alt ? 'img' : undefined}
      aria-label={alt || undefined}
      aria-hidden={alt ? undefined : true}
      data-monochrome={portrait.monochrome || undefined}
      className={animated ? `${className} ${styles.enter}` : className}
      style={{ '--portrait-color': portrait.color, background: 'var(--portrait-color)' }}
      dangerouslySetInnerHTML={{ __html: portrait.svg }}
    />
  );
}

export function UserAvatar({ src, alt, className, animated = true }) {
  const [failedSrc, setFailedSrc] = useState(null);
  if (src && src !== failedSrc) {
    return <img key={src} src={src} className={className} alt={alt} onError={() => setFailedSrc(src)} />;
  }
  return (
    <PortraitAvatar portrait={getFallbackAvatar('user', animated)} animated={animated}
      className={`${className} ${styles.user}`} alt={alt} />
  );
}

export function DefaultModelAvatar({ className, alt, animated = true }) {
  return <PortraitAvatar portrait={getFallbackAvatar('model', animated)} animated={animated} className={className} alt={alt} />;
}
