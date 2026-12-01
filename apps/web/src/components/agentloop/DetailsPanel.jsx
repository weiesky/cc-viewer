import React from 'react';
import styles from './AgentLoopModal.module.css';
import { fmtDuration } from '../../utils/workflowFormat';
import { t } from '../../i18n';

const STATUS_KEY = {
  ok: 'ui.agentLoop.status.ok',
  error: 'ui.agentLoop.status.error',
  running: 'ui.agentLoop.status.running',
};

function fmtTime(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function Row({ k, children }) {
  return (
    <div className={styles.detailRow}>
      <div className={styles.detailKey}>{k}</div>
      <div className={styles.detailVal}>{children}</div>
    </div>
  );
}

/**
 * Docked detail panel for the currently selected span. All content is already
 * in the in-memory span (no fetch): tool input/result for tool spans, the
 * thinking/text excerpt for judgment spans, prompt/description for sub-agents.
 */
function DetailsPanel({ span }) {
  if (!span) {
    return <div className={styles.details}><div className={styles.detailsEmpty}>{t('ui.agentLoop.detailsEmpty')}</div></div>;
  }

  // Title: a tool's name or a sub-agent's name when present, else the localized kind.
  const title = span.label || t(`ui.agentLoop.kind.${span.kind}`);
  const running = span.endMs == null;
  const dur = running ? '' : fmtDuration(span.endMs - span.startMs);
  return (
    <div className={styles.details}>
      <div className={styles.detailsTitle}>
        {title}
        {span.estimated && <span className={styles.detailsBadge}>{t('ui.agentLoop.estimated')}</span>}
      </div>
      <Row k={t('ui.agentLoop.detail.type')}>{t(`ui.agentLoop.kind.${span.kind}`)}</Row>
      <Row k={t('ui.agentLoop.detail.time')}>
        {fmtTime(span.startMs)} – {running ? t('ui.agentLoop.status.running') : fmtTime(span.endMs)}
      </Row>
      {dur && <Row k={t('ui.agentLoop.detail.duration')}>{dur}</Row>}
      <Row k={t('ui.agentLoop.detail.status')}>{t(STATUS_KEY[span.status] || STATUS_KEY.ok)}</Row>
      {span.endSource && <Row k={t('ui.agentLoop.detail.timing')}>{t(`ui.agentLoop.endSource.${span.endSource}`)}</Row>}
      {span.toolName && <Row k={t('ui.agentLoop.detail.tool')}>{span.toolName}</Row>}
      {span.subType && <Row k={t('ui.agentLoop.detail.subType')}>{span.subType}</Row>}
      {span.summary && <Row k={t('ui.agentLoop.detail.summary')}>{span.summary}</Row>}

      {span.text ? (
        <>
          <div className={styles.detailSection}>{t('ui.agentLoop.detail.content')}</div>
          <pre className={styles.detailPre}>{span.text}</pre>
        </>
      ) : null}

      {span.description ? (
        <>
          <div className={styles.detailSection}>{t('ui.agentLoop.detail.summary')}</div>
          <pre className={styles.detailPre}>{span.description}</pre>
        </>
      ) : null}

      {span.prompt ? (
        <>
          <div className={styles.detailSection}>{t('ui.agentLoop.detail.input')}</div>
          <pre className={styles.detailPre}>{span.prompt}</pre>
        </>
      ) : null}

      {!span.prompt && span.toolInput && Object.keys(span.toolInput).length > 0 ? (
        <>
          <div className={styles.detailSection}>{t('ui.agentLoop.detail.input')}</div>
          <pre className={styles.detailPre}>{JSON.stringify(span.toolInput, null, 2)}</pre>
        </>
      ) : null}

      {span.resultText ? (
        <>
          <div className={styles.detailSection}>{t('ui.agentLoop.detail.result')}</div>
          <pre className={styles.detailPre}>{span.resultText}</pre>
        </>
      ) : null}
    </div>
  );
}

export default DetailsPanel;
