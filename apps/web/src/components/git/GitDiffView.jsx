import React, { useState, useEffect, useRef, useCallback, useContext } from 'react';
import { Segmented } from 'antd';
import { apiUrl, withViewParams } from '../../utils/apiUrl';
import { t } from '../../i18n';
import { isImageFile } from '../../utils/commandValidator';
import { isMobile } from '../../env';
import { SettingsContext } from '../../contexts/SettingsContext';
import { resolveDiffViewMode } from '../../utils/splitDiff';
import FullFileDiffView from './FullFileDiffView';
import ImageLightbox from '../common/ImageLightbox';
import styles from './GitDiffView.module.css';

function getFirstChangedLine(oldStr, newStr) {
  const oldLines = (oldStr || '').split('\n');
  const newLines = (newStr || '').split('\n');
  for (let i = 0; i < newLines.length; i++) {
    if (oldLines[i] !== newLines[i]) return i + 1;
  }
  return 1;
}

// Single source for "which renderer does this diff use" — the Unified/Split toggle and the
// content branch below must agree, or the toggle could stay visible over a non-text diff.
function getDiffRenderKind(diffData, filePath) {
  if (!diffData) return null;
  if (diffData.is_large) return 'large';
  if (isImageFile(filePath) && !diffData.is_deleted) return 'image';
  if (diffData.is_binary) return 'binary';
  return 'text';
}

export default function GitDiffView({ filePath, repoPath, commitHash, onClose, onOpenFile, project, instance, sdkMode = false }) {
  const { preferences, updatePreferences } = useContext(SettingsContext);
  const [diffData, setDiffData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [closing, setClosing] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const mounted = useRef(true);
  const containerRef = useRef(null);

  const handleClose = useCallback(() => {
    if (closing) return;
    setClosing(true);
    const el = containerRef.current;
    if (el) {
      el.addEventListener('animationend', () => onClose(), { once: true });
    } else {
      onClose();
    }
  }, [closing, onClose]);

  useEffect(() => {
    mounted.current = true;
    setLoading(true);
    setDiffData(null);
    setError(null);
    setLightboxOpen(false);

    const repoParam = repoPath && repoPath !== '.' ? `&repo=${encodeURIComponent(repoPath)}` : '';
    const commitParam = commitHash ? `&commit=${encodeURIComponent(commitHash)}` : '';
    fetch(apiUrl(withViewParams(`/api/git-diff?files=${encodeURIComponent(filePath)}${repoParam}${commitParam}`, { project, instance })))
      .then(r => {
        if (!r.ok) {
          return r.json().then(err => {
            throw new Error(err.error || 'Failed to load diff');
          }).catch(() => {
            throw new Error(`HTTP ${r.status}`);
          });
        }
        return r.json();
      })
      .then(data => {
        if (mounted.current) {
          if (data.diffs && data.diffs[0]) {
            setDiffData(data.diffs[0]);
          } else {
            setError('No diff data available');
          }
          setLoading(false);
        }
      })
      .catch((err) => {
        if (mounted.current) {
          setError(`${t('ui.fileLoadError')}: ${err.message}`);
          setLoading(false);
        }
      });

    return () => { mounted.current = false; };
  }, [filePath, repoPath, commitHash, project, instance]);

  const resolvedPath = repoPath && repoPath !== '.' ? `${repoPath}/${filePath}` : filePath;

  // Split (side-by-side) is desktop-only: this overlay is also reachable from the Mobile
  // tree (iPad / ?mobile=1 / ?ipad=1) via ChatView, so gate on env isMobile rather than on
  // which entry rendered us. A stored preference always wins; otherwise ccv --sdk defaults
  // to split for users who have never chosen.
  const allowSplit = !isMobile;
  const diffViewMode = resolveDiffViewMode({
    prefValue: preferences?.diffViewMode,
    sdkDefault: !!sdkMode,
    allowSplit,
  });
  // Only offer the toggle when a text diff is actually shown (not image / binary / large).
  const renderKind = getDiffRenderKind(diffData, filePath);
  const isTextDiff = renderKind === 'text';

  return (
    <div ref={containerRef} className={`${styles.gitDiffView}${closing ? ` ${styles.closing}` : ''}`}>
      <div className={styles.header}>
        <div className={styles.headerLeft}>
          <button className={styles.backBtn} onClick={handleClose} title={t('ui.backToChat')}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6"/>
            </svg>
          </button>
          <span
            className={styles.filePath}
            onClick={() => {
              if (onOpenFile && diffData) {
                const line = getFirstChangedLine(diffData.old_content, diffData.new_content);
                onOpenFile(filePath, line);
              }
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && onOpenFile && diffData) {
                const line = getFirstChangedLine(diffData.old_content, diffData.new_content);
                onOpenFile(filePath, line);
              }
            }}
          >{resolvedPath}</span>
          <span className={styles.diffBadge}>DIFF</span>
          {commitHash && (
            <span className={styles.diffBadge} style={{ marginLeft: 4 }} title={commitHash}>{commitHash.substring(0, 7)}</span>
          )}
        </div>
        <div className={styles.headerRight}>
          {isTextDiff && allowSplit && (
            <Segmented
              className={styles.diffViewToggle}
              size="small"
              aria-label={t('ui.diffViewMode')}
              value={diffViewMode}
              onChange={(value) => updatePreferences({ diffViewMode: value })}
              options={[
                { label: t('ui.diffViewUnified'), value: 'unified' },
                { label: t('ui.diffViewSplit'), value: 'split' },
              ]}
            />
          )}
          <button className={styles.closeBtn} onClick={handleClose} title={t('ui.backToChat')}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
          </button>
        </div>
      </div>
      <div className={styles.contentContainer}>
        {loading && <div className={styles.loading}>{t('ui.loading')}</div>}
        {error && <div className={styles.error}>{error}</div>}
        {!loading && !error && diffData && (
          <>
            {renderKind === 'large' ? (
              <div className={styles.largeFileWarning}>
                <p>{t('ui.largeFileWarning')}</p>
                <p className={styles.fileSize}>
                  {t('ui.fileSize')}: {(diffData.size / (1024 * 1024)).toFixed(2)} MB
                </p>
              </div>
            ) : renderKind === 'image' ? (
              <div className={styles.imagePreviewWrap}>
                <img
                  className={styles.imagePreview}
                  src={apiUrl(withViewParams(`/api/file-raw?path=${encodeURIComponent(resolvedPath)}`, { project, instance }))}
                  alt={resolvedPath}
                  onClick={() => setLightboxOpen(true)}
                />
                {lightboxOpen && (
                  <ImageLightbox
                    src={apiUrl(withViewParams(`/api/file-raw?path=${encodeURIComponent(resolvedPath)}`, { project, instance }))}
                    alt={resolvedPath}
                    onClose={() => setLightboxOpen(false)}
                  />
                )}
              </div>
            ) : renderKind === 'binary' ? (
              <div className={styles.binaryNotice}>{t('ui.binaryFileNotice')}</div>
            ) : (
              <FullFileDiffView
                file_path={filePath}
                old_string={diffData.old_content}
                new_string={diffData.new_content}
                viewMode={diffViewMode}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
