import React, { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import { Modal } from 'antd';
import styles from './AgentLoopModal.module.css';
import Minimap from './Minimap';
import TimeAxis from './TimeAxis';
import TimelineView from './TimelineView';
import DetailsPanel from './DetailsPanel';
import { buildAgentLoopModel, buildCompression } from '../../utils/agentLoopModel';
import { getSeqEpochUuid } from '../../utils/sessionManager';
import { apiUrl } from '../../utils/apiUrl';
import { reportSwallowed } from '../../utils/errorReport';
import { t } from '../../i18n';

// Padding (fraction of span) added on each side when zooming to fit a span/turn.
const FIT_PAD_RATIO = 0.1;

/**
 * Resolve the Claude session UUID for the precise-timing endpoint. Prefers the
 * v2 `_seqEpoch` (live + normalized history), falls back to a legacy entry's
 * `x-claude-code-session-id` header. Returns null when unresolvable (the fetch
 * is skipped and timing stays estimated).
 */
function resolveTranscriptSessionId({ mainAgentSessions, requests }) {
  const sessions = Array.isArray(mainAgentSessions) ? mainAgentSessions : [];
  for (let i = sessions.length - 1; i >= 0; i--) {
    const uuid = getSeqEpochUuid(sessions[i]?._seqEpoch);
    if (uuid) return uuid;
  }
  const reqs = Array.isArray(requests) ? requests : [];
  for (let i = reqs.length - 1; i >= 0; i--) {
    const uuid = getSeqEpochUuid(reqs[i]?._seqEpoch);
    if (uuid) return uuid;
    const hdr = reqs[i] && reqs[i].headers && reqs[i].headers['x-claude-code-session-id'];
    if (typeof hdr === 'string' && hdr) return hdr.toLowerCase();
  }
  return null;
}

// Minimum viewport span in DISPLAY UNITS — prevents zooming to a degenerate width.
const MIN_VIEW_UNITS = 500;

/**
 * Normalize a viewport (display units) so it is ordered, within [0, totalUnits],
 * and at least MIN_VIEW_UNITS wide. Degenerate data (small totalUnits) is clamped
 * to the available span rather than snapping forever.
 * @param {number} startU @param {number} endU @param {number} totalUnits
 * @returns {{startU:number,endU:number}}
 */
function normalizeViewU(startU, endU, totalUnits) {
  const total = Math.max(totalUnits, 1);
  let s = Number.isFinite(startU) ? startU : 0;
  let e = Number.isFinite(endU) ? endU : total;
  if (e < s) [s, e] = [e, s];
  let span = e - s;
  const minSpan = Math.min(MIN_VIEW_UNITS, total);
  if (span < minSpan) {
    span = minSpan;
    const mid = (s + e) / 2;
    s = mid - span / 2;
    e = mid + span / 2;
  }
  if (span >= total) { s = 0; e = total; }
  else {
    if (s < 0) { s = 0; e = span; }
    if (e > total) { e = total; s = e - span; }
  }
  return { startU: s, endU: e };
}

/**
 * Agent-Loop analysis popup: a DevTools-Performance-style zoomable timeline of
 * the currently loaded session. Parsing (buildAgentLoopModel) runs from the
 * already-loaded `requests`/`mainAgentSessions` props, so it works identically
 * for live CLI, SDK, and imported-history (`?logfile=`) sessions.
 *
 * Phase 2: the model rebuilds when `requests` changes (live streaming); the
 * user's viewport is preserved across rebuilds unless Follow mode is on (which
 * pins the right edge to the latest data end and yields to any manual pan/zoom).
 * A compress toggle collapses idle gaps to fixed-width bands via a
 * time→displayUnits mapping shared by the minimap, axis, and timeline.
 *
 * Step B: when the server can read the session's Claude Code transcript, precise
 * per-tool start/end times are fetched on open and merged as overrides
 * (endSource 'transcript'); otherwise spans keep the estimated carrier bound.
 */
function AgentLoopModal({ open, requests, mainAgentSessions, onClose }) {
  const [toolTimings, setToolTimings] = useState(null);
  const sessionUuid = useMemo(
    () => (open ? resolveTranscriptSessionId({ mainAgentSessions, requests }) : null),
    [open, mainAgentSessions, requests]
  );

  const model = useMemo(
    () => (open ? buildAgentLoopModel(requests, mainAgentSessions, { timingOverrides: toolTimings || undefined }) : null),
    [open, requests, mainAgentSessions, toolTimings]
  );

  // Fetch precise tool timings once per open when the session UUID is known.
  // Empty/unavailable → keep toolTimings null (estimated fallback).
  useEffect(() => {
    if (!open || !sessionUuid) {
      setToolTimings(null);
      return;
    }
    const ctrl = new AbortController();
    fetch(apiUrl(`/api/agent-loop-timings?session=${encodeURIComponent(sessionUuid)}`), { signal: ctrl.signal })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(data => {
        if (ctrl.signal.aborted) return;
        setToolTimings(data && data.ok && data.available && data.timings ? data.timings : null);
      })
      .catch(err => {
        if (err && err.name === 'AbortError') return;
        reportSwallowed('agentLoop.timings.fetch', err);
        if (!ctrl.signal.aborted) setToolTimings(null);
      });
    return () => ctrl.abort();
  }, [open, sessionUuid]);

  const [viewU, setViewU] = useState({ startU: 0, endU: 0 });
  const [selectedId, setSelectedId] = useState(null);
  const [follow, setFollow] = useState(true);
  const [compress, setCompress] = useState(true); // "compress idle gaps" on by default

  // Compression (TimeScale) mapping for the current data range.
  const compression = useMemo(() => {
    if (!model || model.dataStartMs == null) return null;
    if (!compress) return buildCompression([], model.dataStartMs, model.dataEndMs);
    return buildCompression(model.gaps, model.dataStartMs, model.dataEndMs);
  }, [model, compress]);

  const totalUnits = compression ? compression.totalUnits : 1;

  // Convert the units viewport to ms for the render components (they consume ms).
  const view = useMemo(() => {
    const toM = compression ? compression.toMs : (u) => u;
    return { start: toM(viewU.startU), end: toM(viewU.endU) };
  }, [viewU, compression]);

  // Refs that survive live rebuilds / avoid stale closures in callbacks.
  const fittedRef = useRef(false);
  const followRef = useRef(follow);
  followRef.current = follow;
  const viewURef = useRef(viewU);
  viewURef.current = viewU;
  const compressionRef = useRef(null);
  compressionRef.current = compression;
  const totalUnitsRef = useRef(1);
  totalUnitsRef.current = totalUnits;

  // The single viewport reducer: every transition goes through normalizeViewU in
  // display units, so pan/zoom/fit/follow can never produce a degenerate/frozen view.
  const setViewU_Norm = useCallback((startU, endU, { user = true } = {}) => {
    if (user && followRef.current) setFollow(false);
    setViewU(prev => {
      const n = normalizeViewU(startU, endU, totalUnitsRef.current);
      return (n.startU === prev.startU && n.endU === prev.endU) ? prev : n;
    });
  }, []);

  // handleViewChange receives raw ms from the render components; convert to units.
  const handleViewChange = useCallback((start, end, { user = true } = {}) => {
    const toU = compressionRef.current ? compressionRef.current.toUnits : (ms) => ms;
    setViewU_Norm(toU(start), toU(end), { user });
  }, [setViewU_Norm]);

  // Reset per-open UI state when the modal is (re)opened.
  useEffect(() => {
    if (open) {
      fittedRef.current = false;
      setSelectedId(null);
      setFollow(true);
      setCompress(true);
    }
  }, [open]);

  // Initial fit on open (once). Then preserve across live rebuilds; when Follow is
  // on, pin the right edge to the latest data end (in units). On a scale change
  // (compress toggle / gap-set change), re-normalize instead of recomputing from ms.
  useEffect(() => {
    if (!open || !model || model.dataStartMs == null) return;
    if (!fittedRef.current) {
      fittedRef.current = true;
      setViewU({ startU: 0, endU: totalUnitsRef.current });
      return;
    }
    if (followRef.current) {
      setViewU(prev => {
        const span = prev.endU - prev.startU;
        const end = totalUnitsRef.current;
        return normalizeViewU(end - span, end, totalUnitsRef.current);
      });
    } else {
      // Scale change: re-normalize the existing units window against the new scale.
      setViewU(prev => normalizeViewU(prev.startU, prev.endU, totalUnitsRef.current));
    }
  }, [open, model, compression]);

  // Idempotent select (not toggle): a double-click fires click,click,dblclick —
  // a toggle would select→deselect→zoom and leave inconsistent state.
  const handleSelect = useCallback((span) => {
    setSelectedId(span.id);
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedId(null);
  }, []);

  // Zoom the viewport to fit a span/turn (double-click or breadcrumb). The target
  // is converted to display units, padded there, then normalized — so it stays
  // correct under compression and never caps to the whole data range.
  const fitRange = useCallback((startMs, endMs) => {
    const comp = compressionRef.current;
    if (!comp) return;
    const toU = comp.toUnits;
    const startU = toU(startMs);
    const endU = toU(endMs);
    const spanU = Math.max(endU - startU, 1);
    const padU = Math.max(spanU * FIT_PAD_RATIO, totalUnitsRef.current * 0.001);
    setViewU_Norm(startU - padU, endU + padU);
  }, [setViewU_Norm]);

  const handleZoomToSpan = useCallback((span) => {
    // A running span (endMs null) zooms to its start-to-now window.
    fitRange(span.startMs, span.endMs != null ? span.endMs : (model?.dataEndMs ?? span.startMs));
  }, [fitRange, model]);

  // The turn (breadcrumb) whose [prevEnd, nextStart) window a crumb click fits.
  // Consecutive prompts can share one timestamp (a queued-prompt burst), so the raw
  // interval can be ~0 — expand it to a minimum display-units window centered on
  // the turn so the view shows the turn's activity instead of a degenerate sliver.
  const fitTurn = useCallback((turn, index) => {
    const turns = model?.turns || [];
    const next = turns[index + 1];
    const comp = compressionRef.current;
    if (!comp) return;
    const toU = comp.toUnits;
    const rawEnd = next ? next.tsMs : (model?.dataEndMs ?? turn.tsMs);
    let startU = toU(turn.tsMs);
    let endU = toU(Math.max(rawEnd, turn.tsMs + 1));
    // Degenerate window → expand to a minimum units window centered on the turn.
    const minU = Math.min(Math.max(totalUnitsRef.current * 0.01, MIN_VIEW_UNITS), totalUnitsRef.current);
    if (endU - startU < minU) {
      const mid = toU(turn.tsMs);
      startU = mid - minU / 2;
      endU = mid + minU / 2;
    }
    const padU = Math.max((endU - startU) * FIT_PAD_RATIO, totalUnitsRef.current * 0.001);
    setViewU_Norm(startU - padU, endU + padU);
  }, [model, setViewU_Norm]);

  // Flatten spans to find the selected one for the details panel.
  const selectedSpan = useMemo(() => {
    if (!model || !selectedId) return null;
    for (const lane of model.lanes) {
      const found = lane.spans.find(s => s.id === selectedId);
      if (found) return found;
    }
    return null;
  }, [model, selectedId]);

  const hasData = model && model.lanes.length > 0 && model.dataStartMs != null;
  const turns = model?.turns || [];
  const gaps = model?.gaps || [];

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      closable
      maskClosable={false}
      zIndex={1100}
      width="calc(100vw - 80px)"
      centered
      destroyOnHidden
      title={<span>{t('ui.agentLoop.title')}</span>}
      styles={{
        header: { background: 'var(--bg-container)', borderBottom: '1px solid var(--border-primary)', padding: '12px 20px' },
        body: { background: 'var(--bg-base)', height: 'calc(100vh - 160px)', overflow: 'hidden', padding: 0 },
        mask: { background: 'rgba(0,0,0,0.7)' },
        content: { background: 'var(--bg-container)', border: '1px solid var(--border-primary)', borderRadius: 8, padding: 0 },
      }}
    >
      {hasData ? (
        <div className={styles.layout}>
          <div className={styles.toolbar}>
            <div className={styles.crumbs}>
              {turns.map((turn, i) => (
                <React.Fragment key={`${turn.tsMs}-${i}`}>
                  {i > 0 && <span className={styles.crumbSep}>›</span>}
                  <button
                    className={styles.crumb}
                    title={turn.text}
                    onClick={() => fitTurn(turn, i)}
                  >
                    {turn.text}
                  </button>
                </React.Fragment>
              ))}
            </div>
            <button
              className={`${styles.toggle} ${compress ? styles.toggleActive : ''}`}
              onClick={() => setCompress(c => !c)}
              disabled={gaps.length === 0}
              title={gaps.length === 0 ? t('ui.agentLoop.compressGapsNone') : t('ui.agentLoop.compressGapsTip')}
            >
              {t('ui.agentLoop.compressGaps')}
            </button>
            <button
              className={`${styles.toggle} ${follow ? styles.toggleActive : ''}`}
              onClick={() => {
                setFollow(f => {
                  const next = !f;
                  // Re-pin immediately (in units) when turning Follow on, even on a
                  // finished session where no further model change would trigger it.
                  if (next) {
                    setViewU(prev => {
                      const span = prev.endU - prev.startU;
                      const end = totalUnitsRef.current;
                      return normalizeViewU(end - span, end, totalUnitsRef.current);
                    });
                  }
                  return next;
                });
              }}
              title={t('ui.agentLoop.followTip')}
            >
              {t('ui.agentLoop.follow')}
            </button>
          </div>
          <div className={styles.note}>{t('ui.agentLoop.estimatedNote')}</div>
          <Minimap
            lanes={model.lanes}
            dataStartMs={model.dataStartMs}
            dataEndMs={model.dataEndMs}
            viewStartMs={view.start}
            viewEndMs={view.end}
            compression={compression}
            onViewChange={handleViewChange}
          />
          <div className={styles.body}>
            <div className={styles.center}>
              <TimeAxis viewStartMs={view.start} viewEndMs={view.end} compression={compression} />
              <TimelineView
                lanes={model.lanes}
                viewStartMs={view.start}
                viewEndMs={view.end}
                compression={compression}
                onViewChange={handleViewChange}
                selectedId={selectedId}
                onSelect={handleSelect}
                onClearSelection={handleClearSelection}
                onZoomToSpan={handleZoomToSpan}
              />
            </div>
            <DetailsPanel span={selectedSpan} />
          </div>
        </div>
      ) : (
        <div className={styles.emptyState}>{t('ui.agentLoop.empty')}</div>
      )}
    </Modal>
  );
}

export default AgentLoopModal;
