import React, { useMemo } from 'react';
import { Table, Checkbox, Button, Tag, Popover } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { t } from '../../i18n';
import { formatSize, formatTimestamp } from '../../utils/formatters';
import { apiUrl } from '../../utils/apiUrl';
import { findUserImageRefs, segmentUserTextWithImages } from '../../utils/userImageRefs';
import ImageLightbox from '../common/ImageLightbox';
import { ImagePlaceholderIcon } from '../common/ImagePlaceholder';
import styles from '../../App.module.css';

const EMPTY_SET = new Set();

// Log-overview popover thumbnail: an uploaded-image ref renders compact and
// clickable; a missing/deleted file degrades to the bare theme-aware SVG icon
// (no "[图片]" text) instead of a broken-image icon.
function PreviewImage({ path, onPreview }) {
  const [failed, setFailed] = React.useState(false);
  if (failed) {
    return <ImagePlaceholderIcon className={styles.previewImageFallbackIcon} />;
  }
  return (
    <img
      src={apiUrl(`/api/file-raw?path=${encodeURIComponent(path)}`)}
      alt={path.split('/').pop()}
      className={styles.previewThumb}
      loading="lazy"
      decoding="async"
      onClick={(e) => { e.stopPropagation(); onPreview(path); }}
      onError={() => setFailed(true)}
    />
  );
}

// One log-overview popover item: prompt previews are flattened one-line
// strings that may embed uploaded-image refs ("/tmp/cc-viewer-uploads/x.png").
// Items without refs render byte-identically to the old <pre> text item.
function PreviewItemContent({ text, onPreview }) {
  const segments = segmentUserTextWithImages(text);
  if (!segments.some((seg) => seg.type === 'image')) {
    return <pre className={styles.previewText}>{text}</pre>;
  }
  return (
    <pre className={styles.previewText}>
      {segments.map((seg, i) => (seg.type === 'image' ? (
        <PreviewImage key={`img-${i}`} path={seg.path} onPreview={onPreview} />
      ) : (
        <React.Fragment key={`txt-${i}`}>{seg.text}</React.Fragment>
      )))}
    </pre>
  );
}

// List-cell display: image refs show as the bare SVG icon glyph (no "[图片]"
// text), matching the user-prompt nav. Ref-free rows stay plain text; the
// trigger spans keep their ellipsis classes, so long text still truncates
// with "…" around the icon.
function renderCellDisplay(rawDisplay) {
  const segments = segmentUserTextWithImages(rawDisplay);
  if (!segments.some((seg) => seg.type === 'image')) {
    return rawDisplay;
  }
  const out = [];
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg.type === 'image') {
      out.push(<ImagePlaceholderIcon key={`img-${i}`} className={styles.imagePlaceholderIcon} />);
    } else {
      out.push(<React.Fragment key={`txt-${i}`}>{seg.text}</React.Fragment>);
    }
  }
  return out;
}

function LogTable({ logs, mobile, selectedLogs = EMPTY_SET, onToggleSelect, onOpenLog, onDownloadLog, pagination = false }) {
  // Single hoisted lightbox: lives outside the Popover, so it survives the
  // popover closing, and carries an explicit zIndex safely above the antd
  // overlay stack (Modal 1000 / Popover ≈1070) — the lightbox's own default
  // is 1050, which would render underneath them.
  const [lightboxSrc, setLightboxSrc] = React.useState(null);
  const openPreview = React.useCallback(
    (path) => setLightboxSrc({
      src: apiUrl(`/api/file-raw?path=${encodeURIComponent(path)}`),
      alt: path.split('/').pop(),
    }),
    [],
  );

  const columns = useMemo(() => [
    {
      title: '',
      dataIndex: 'file',
      key: 'check',
      width: 40,
      fixed: mobile ? 'left' : false,
      // 1.7.0: every row is a v2 session; selection feeds the soft-delete.
      render: (file) => (
        <Checkbox
          checked={selectedLogs.has(file) || false}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => { e.stopPropagation(); onToggleSelect(file, e.target.checked); }}
        />
      ),
    },
    {
      title: t('ui.logTime'),
      dataIndex: 'timestamp',
      key: 'time',
      width: mobile ? 150 : 180,
      render: (ts) => <span className={styles.tableTimestampCell}>{formatTimestamp(ts, mobile)}</span>,
    },
    {
      title: t('ui.logPreview'),
      dataIndex: 'preview',
      key: 'preview',
      width: mobile ? 150 : undefined,
      ellipsis: true,
      render: (arr) => {
        if (!Array.isArray(arr) || arr.length === 0) {
          return '—';
        }
        const first = arr[0];
        // 防 server 偶发返回 [null] / [undefined] / [number] — 强制 string 才用作 displayText
        if (typeof first !== 'string') return '—';
        // The concat gate measures the RAW first prompt (unchanged semantics).
        const rawDisplay = (first.length <= 30 && arr.length > 1 && typeof arr[1] === 'string')
          ? `${first} | ${arr[1]}`
          : first;
        const displayContent = renderCellDisplay(rawDisplay);
        // Rows whose first prompt embeds an image ref need the popover even
        // with a single prompt — the thumbnail only exists inside the popover.
        // NOTE: segmentUserTextWithImages and findUserImageRefs both run the
        // same single-pass regex over a ≤100-char string, so the second scan
        // stays cheaper than threading the refs through both display shapes.
        const hasImageRef = findUserImageRefs(first).length > 0;
        if (arr.length <= 1 && !hasImageRef) {
          return <span className={styles.tablePreviewText}>{displayContent}</span>;
        }
        return (
          <Popover
            trigger={mobile ? 'click' : 'hover'}
            placement={mobile ? 'bottomLeft' : 'leftTop'}
            autoAdjustOverflow={{ adjustX: false, adjustY: true }}
            overlayInnerStyle={{
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-hover)',
              borderRadius: 8,
              padding: 0,
              maxHeight: 400,
              overflowY: 'auto',
            }}
            // Function-form content keeps the segment construction out of the
            // cell render itself; note antd still invokes the render prop on
            // every Popover render (open or closed), so laziness here is
            // limited to DOM mounting, not element construction.
            content={() => (
              <div className={styles.previewPopover}>
                {arr.map((text, i) => (typeof text === 'string' ? (
                  <div key={i} className={styles.previewItem}>
                    <PreviewItemContent text={text} onPreview={openPreview} />
                  </div>
                ) : null))}
              </div>
            )}
          >
            <span
              className={styles.tablePreviewTextClickable}
              style={{ textDecoration: mobile ? 'underline dotted #666' : 'none' }}
              // Mobile only: a tap opens the popover and must not also toggle
              // the row selection. Desktop keeps the row-click toggle (hover
              // already opens the popover, so no guard is needed there).
              onClick={mobile ? (e) => e.stopPropagation() : undefined}
            >{displayContent}</span>
          </Popover>
        );
      },
    },
    {
      title: t('ui.logSize'),
      dataIndex: 'size',
      key: 'size',
      width: 90,
      render: (v) => <Tag className={styles.tableTag}>{formatSize(v)}</Tag>,
    },
    {
      title: t('ui.logActions'),
      key: 'actions',
      width: mobile ? 120 : 130,
      render: (_, log) => (
        <span className={styles.tableActionsCell}>
          <Button size="small" type="primary" onClick={(e) => { e.stopPropagation(); onOpenLog(log.file); }}>
            {t('ui.openLog')}
          </Button>
          <Button size="small" icon={<DownloadOutlined />} title={t('ui.downloadLog')} onClick={(e) => { e.stopPropagation(); onDownloadLog(log.file); }} />
        </span>
      ),
    },
  ], [mobile, selectedLogs, onToggleSelect, onOpenLog, onDownloadLog, openPreview]);

  return (
    <>
      <Table
        size="small"
        dataSource={logs}
        columns={columns}
        rowKey="file"
        pagination={pagination}
        // Desktop scroll.y makes antd split the table into a sticky header + an
        // internally-scrolling body, so the header stays put and the pagination
        // (rendered after the table, outside the scrolling body) stays pinned to
        // the bottom of the fixed-height .logsModalContent box. 505 ≈ the 600px
        // box minus header + pagination heights; a short page just leaves stable
        // empty space instead of collapsing. Mobile is server-paginated too, so
        // it needs its own scroll.y (header sticky, body scrolls inside the
        // .mobileLogMgmtBody overlay) plus x:'max-content' for wide columns.
        scroll={mobile ? { x: 'max-content', y: 'calc(100vh - 220px)' } : { y: 505 }}
        onRow={(log) => ({
          onClick: () => {
            const checked = !selectedLogs.has(log.file);
            onToggleSelect(log.file, checked);
          },
          style: { cursor: 'pointer' },
        })}
      />
      {lightboxSrc && (
        <ImageLightbox src={lightboxSrc.src} alt={lightboxSrc.alt} zIndex={1300} onClose={() => setLightboxSrc(null)} />
      )}
    </>
  );
}

export default LogTable;
