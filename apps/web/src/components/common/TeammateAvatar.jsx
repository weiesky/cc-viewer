import React from 'react';
import styles from './TeammateAvatar.module.css';

export default function TeammateAvatar({ portrait, className, animated = true }) {
  return (
    <div
      className={animated ? `${className} ${styles.enter}` : className}
      style={{ '--portrait-color': portrait.color, background: 'var(--portrait-color)' }}
      dangerouslySetInnerHTML={{ __html: portrait.svg }}
    />
  );
}
