import React from 'react';
import ImageLightbox from './ImageLightbox';
import styles from './ChatImage.module.css';

/**
 * User-uploaded image with click-to-zoom, extracted from ChatMessage so it can
 * be shared by any surface that renders user image refs (currently: chat user
 * bubbles and the user-prompts modal). `fallbackText` accepts any React node —
 * chat passes the raw ref string, the modal passes an icon placeholder.
 * Optional props:
 * - imgClassName: appended to the base img class (a scoped override selector
 *   wins by specificity, without !important). Used by the modal thumbnail.
 * - lightboxZIndex: forwarded to ImageLightbox — required when the image lives
 *   inside an antd overlay (antd z-indexes are above the lightbox's default
 *   1050).
 */
export default function ChatImage({ src, alt, fallbackText, imgClassName, lightboxZIndex }) {
  const [failed, setFailed] = React.useState(false);
  const [lightboxOpen, setLightboxOpen] = React.useState(false);
  if (failed) {
    return <span className={styles.chatImageFallback}>{fallbackText}</span>;
  }
  return (
    <>
      <img
        src={src}
        alt={alt}
        className={imgClassName ? `${styles.chatImageImg} ${imgClassName}` : styles.chatImageImg}
        loading="lazy"
        decoding="async"
        onClick={() => setLightboxOpen(true)}
        onError={() => setFailed(true)}
      />
      {lightboxOpen && (
        <ImageLightbox src={src} alt={alt} zIndex={lightboxZIndex} onClose={() => setLightboxOpen(false)} />
      )}
    </>
  );
}
