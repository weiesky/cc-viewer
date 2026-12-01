import React, { useRef, useCallback, useEffect } from 'react';
import styles from './AgentLoopModal.module.css';
import { usePreviewTip } from '../common/HoverPreviewTip';
import { fmtDuration } from '../../utils/workflowFormat';
import { t } from '../../i18n';

// Below this on-screen width a bar collapses to a thin tick (cheap LOD).
const THIN_PX = 6;

// Localized display label for a span (the model stores a machine `kind`, not text).
function spanLabel(span) {
  if (span.label) return span.label; // tool name / sub-agent name
  return t(`ui.agentLoop.kind.${span.kind}`);
}

// Localized display label for a lane. Sub-agent lanes show the agent's own name
// (or its spawn description) so dozens of lanes are distinguishable; the main
// lanes use the localized kind.
function laneLabel(lane) {
  if (lane.kind === 'subagent') return lane.label || lane.subType || t('ui.agentLoop.kind.subagent');
  return t(`ui.agentLoop.kind.${lane.kind}`);
}

function spanTooltip(span) {
  const running = span.endMs == null;
  const dur = running ? '' : fmtDuration(span.endMs - span.startMs);
  const parts = [spanLabel(span)];
  if (span.summary) parts.push(span.summary);
  if (dur) parts.push(dur);
  // Show the end basis. Thinking/text spans are slice-estimated and lifecycle
  // spans are spawn→carrier/override, so only tool spans carry an endSource;
  // for the rest omit it rather than mislabeling the basis as the carrier bound.
  const endSource = span.endSource || (span.kind === 'thinking' || span.kind === 'text' ? 'slice' : null);
  if (endSource) parts.push(t(`ui.agentLoop.endSource.${endSource}`));
  return parts.join(' · ');
}

/**
 * The main zoomable timeline. Renders one row per lane with absolutely
 * positioned bars derived from the shared viewport [viewStartMs, viewEndMs].
 *
 * Interactions:
 *   - wheel                → pan horizontally (deltaX) or scroll vertically
 *   - Ctrl/Cmd+wheel       → zoom anchored at the cursor (trackpad pinch)
 *   - Shift+wheel          → pan horizontally (mouse)
 *   - drag on empty track  → pan
 *   - click a bar          → select it (opens details)
 */
function TimelineView({ lanes, viewStartMs, viewEndMs, compression, onViewChange, selectedId, onSelect, onClearSelection, onZoomToSpan }) {
  const { previewHandlers, previewNode } = usePreviewTip();
  const timelineRef = useRef(null);
  const panRef = useRef(null); // { startX, origStartU, origEndU, pxPerU, moved }
  const viewRef = useRef({ viewStartMs, viewEndMs });
  viewRef.current = { viewStartMs, viewEndMs };
  // Keep the compression mapping in a ref so the wheel handler (registered once)
  // never closes over a stale mapping after the compress toggle flips.
  const compressionRef = useRef(compression);
  compressionRef.current = compression;

  // Positions are computed in *display units* (compressed or identity), so a
  // shared mapping keeps the timeline, minimap, and axis in lockstep.
  const toUnits = compression ? compression.toUnits : (ms) => ms;
  const toMs = compression ? compression.toMs : (u) => u;
  const gapBands = compression ? compression.gapBands : [];

  const viewStartU = toUnits(viewStartMs);
  const viewEndU = toUnits(viewEndMs);
  const viewSpan = Math.max(viewEndU - viewStartU, 1);
  const pct = (ms) => ((toUnits(ms) - viewStartU) / viewSpan) * 100;
  const widthPct = (s, e) => Math.max(((toUnits(e) - toUnits(s)) / viewSpan) * 100, 0);

  // Wheel: pan by default; zoom when Ctrl/Cmd (trackpad pinch) or Shift is held.
  // A wheel *gesture* is locked to pan OR zoom on its first event (trackpad pinch
  // emits ctrlKey-wheel whose dominant axis can flip between events, which used to
  // flip the mode mid-gesture and collapse the view). The lock resets after a
  // short idle so a new gesture is re-classified.
  useEffect(() => {
    const el = timelineRef.current;
    if (!el) return;
    const GESTURE_IDLE_MS = 200; // idle window that ends a gesture
    let gestureMode = null;      // 'pan' | 'zoom' | 'scroll' | null
    let idleTimer = null;
    const endGesture = () => { gestureMode = null; idleTimer = null; };
    const armIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(endGesture, GESTURE_IDLE_MS);
    };
    // Normalize a wheel delta to pixels (deltaMode 0=pixel, 1=line, 2=page).
    const norm = (e) => {
      let dx = e.deltaX, dy = e.deltaY;
      if (e.deltaMode === 1) { dx *= 16; dy *= 16; }
      else if (e.deltaMode === 2) { dx *= el.clientWidth || 1; dy *= el.clientHeight || 1; }
      return { dx, dy };
    };
    const onWheel = (e) => {
      const { viewStartMs: vs, viewEndMs: ve } = viewRef.current;
      const comp = compressionRef.current;
      const toU = comp ? comp.toUnits : (ms) => ms;
      const toM = comp ? comp.toMs : (u) => u;
      const { dx, dy } = norm(e);
      // Zoom = pinch (Ctrl/Cmd-wheel), vertical intent. Shift+wheel is the browser
      // convention for horizontal scroll — Chromium does NOT swap deltaX/deltaY for
      // it, so Shift+wheel arrives as vertical delta and MUST be treated as pan,
      // not zoom (this was the residual mis-fire). Pan also covers horizontal swipes.
      const zoomKey = (e.ctrlKey || e.metaKey) && !e.shiftKey;
      // Classify the gesture on its first event and lock it for the whole gesture
      // (trackpad pinch flips the dominant axis between events, which used to flip
      // the mode mid-gesture and collapse the view).
      if (gestureMode === null) {
        if (zoomKey && Math.abs(dy) > 1.5 * Math.abs(dx)) gestureMode = 'zoom';
        else if (e.shiftKey || Math.abs(dx) > Math.abs(dy)) gestureMode = 'pan';
        else gestureMode = 'scroll';
      }
      armIdle();
      if (gestureMode === 'zoom') {
        // Zoom anchored at the cursor's x position within the MAIN lane track (the
        // actual timeline content width — never a scrolled sub-lane track or the
        // padded .timeline element).
        e.preventDefault();
        // CSS Modules hashes .mainLanes, so query by the stable data attribute;
        // the first match is the first main lane track (main lanes precede the
        // sub-lane region in the DOM).
        const mainTrack = el.querySelector('[data-lane-track]') || el;
        const rect = mainTrack.getBoundingClientRect();
        const ratio = rect.width ? Math.min(Math.max((e.clientX - rect.left) / rect.width, 0), 1) : 0.5;
        const startU = toU(vs);
        const endU = toU(ve);
        const spanU = Math.max(endU - startU, 1);
        const anchorU = startU + ratio * spanU;
        // Clamp the per-event factor so a huge delta (page-mode / free-spin wheel)
        // can't collapse the view in one event (speedscope clamps 0.1–10 likewise).
        const factor = Math.min(Math.max(Math.exp(dy * 0.0015), 0.5), 2);
        const newSpanU = Math.max(spanU * factor, 1);
        onViewChange(toM(anchorU - ratio * newSpanU), toM(anchorU + (1 - ratio) * newSpanU));
      } else if (gestureMode === 'pan') {
        e.preventDefault();
        const spanU = Math.max(toU(ve) - toU(vs), 1);
        // Use the main track's content width for the px-per-unit scale.
        const mainTrack = el.querySelector('[data-lane-track]') || el;
        const pxPerU = (mainTrack.clientWidth || 1) / spanU;
        // Shift+wheel (mouse) carries only deltaY; map it to horizontal pan.
        const hd = dx !== 0 ? dx : dy;
        let deltaU = hd / (pxPerU || 1);
        // Clamp the translation in UNITS (preserving span) BEFORE toMs — otherwise
        // an out-of-range endpoint is clamped by toMs while the other moves,
        // shrinking the window (the drag-collapse bug).
        const totalU = comp && comp.totalUnits ? comp.totalUnits : spanU;
        const startU0 = toU(vs);
        const minDelta = 0 - startU0;
        const maxDelta = totalU - (startU0 + spanU);
        deltaU = Math.min(Math.max(deltaU, minDelta), maxDelta);
        onViewChange(toM(startU0 + deltaU), toM(startU0 + spanU + deltaU));
      }
      // 'scroll': no preventDefault — native vertical overflow-y handles it.
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (idleTimer) clearTimeout(idleTimer);
    };
  }, [onViewChange]);

  // Drag on empty track → pan (in display units); a bare click (no drag) clears selection.
  const onTrackMouseDown = useCallback((e) => {
    if (e.target.closest('[data-span-bar]')) return; // bar click handles itself
    e.preventDefault();
    const { viewStartMs: vs, viewEndMs: ve } = viewRef.current;
    const el = timelineRef.current;
    const comp = compressionRef.current;
    const spanU = Math.max(toUnits(ve) - toUnits(vs), 1);
    const origStartU = toUnits(vs);
    const totalU = comp && comp.totalUnits ? comp.totalUnits : spanU;
    // Scale px→units off the first main lane track's content width (the padded
    // .timeline includes the 92px label gutter, which would inflate the scale).
    const trackEl = el?.querySelector('[data-lane-track]') || el;
    panRef.current = { startX: e.clientX, origStartU, spanU, totalU, pxPerU: (trackEl?.clientWidth || 1) / spanU, moved: false };
    const onMove = (ev) => {
      const d = panRef.current;
      if (!d) return;
      if (Math.abs(ev.clientX - d.startX) > 3) d.moved = true;
      let deltaU = -(ev.clientX - d.startX) / (d.pxPerU || 1);
      // Clamp the translation in UNITS (preserving span) before toMs, so an
      // out-of-range endpoint doesn't collapse the window.
      const minDelta = 0 - d.origStartU;
      const maxDelta = d.totalU - (d.origStartU + d.spanU);
      deltaU = Math.min(Math.max(deltaU, minDelta), maxDelta);
      onViewChange(toMs(d.origStartU + deltaU), toMs(d.origStartU + d.spanU + deltaU));
    };
    const onUp = () => {
      const wasClick = panRef.current && !panRef.current.moved;
      panRef.current = null;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      if (wasClick) onClearSelection();
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [onViewChange, onClearSelection, compression]);

  // Only render spans intersecting the viewport (culling). A running span
  // (endMs null) is treated as extending to the view end.
  const visibleSpans = (lane) => lane.spans.filter(s => (s.endMs ?? viewEndMs) >= viewStartMs && s.startMs <= viewEndMs);
  // A span that counts as "work" in the selected interval (excludes the always-
  // full-range lifecycle background and the track divider).
  const isWorkSpan = (s) => s.kind !== 'subagent' && s.kind !== 'separator';
  // Right edge used for a running span's width.
  const runningEndMs = (s) => (s.endMs != null ? s.endMs : viewEndMs);

  // Split lanes into the pinned main lanes (top, always visible) and the
  // independently scrollable sub-agent region. Hide a sub-agent lane when it has
  // no work in the selected interval (no thinking/tool span intersecting the view)
  // — keeps the sub-agent list short and free of irrelevant empty rows.
  const mainLanes = lanes.filter(l => l.kind !== 'subagent');
  const subLanes = lanes.filter(l => l.kind === 'subagent').filter(l => visibleSpans(l).some(isWorkSpan));

  const renderLaneRow = (lane) => (
    <div
      key={lane.id}
      className={`${styles.laneRow} ${lane.kind === 'subagent' ? `${styles.subagentLaneRow} ${styles.laneRowSub}` : ''}`}
    >
      <div
        className={`${styles.laneLabel} ${lane.kind === 'subagent' ? styles.subagentLaneLabel : ''}`}
        title={laneLabel(lane)}
        style={lane.kind === 'subagent' ? { borderLeftColor: lane.color } : undefined}
      >
        {laneLabel(lane)}
      </div>
      <div className={styles.laneTrack} data-lane-track onMouseDown={onTrackMouseDown}>
        {gapBands.map((g, gi) => {
          const l = ((g.startUnits - viewStartU) / viewSpan) * 100;
          const w = ((g.endUnits - g.startUnits) / viewSpan) * 100;
          if (l + w < 0 || l > 100) return null;
          return <div key={`gap-${gi}`} className={styles.gapBand} style={{ left: `${l}%`, width: `${w}%` }} />;
        })}
        {visibleSpans(lane).map((s) => {
          const wPct = widthPct(s.startMs, runningEndMs(s));
          const pxWidth = (wPct / 100) * (timelineRef.current?.clientWidth || 0);
          const thin = pxWidth < THIN_PX;
          const left = `${pct(s.startMs)}%`;
          const width = `${Math.max(wPct, 0.15)}%`;

          // Divider between a sub-agent lane's thinking and tool tracks.
          if (s.kind === 'separator') {
            return <div key={s.id} className={styles.trackDivider} style={{ left, width }} />;
          }
          // The sub-agent lifecycle span renders as a faint background band;
          // the agent's own thinking/tool spans layer on top.
          if (s.kind === 'subagent') {
            return (
              <div
                key={s.id}
                data-span-bar
                data-preview={spanTooltip(s)}
                className={`${styles.bar} ${styles.lifecycleBar} ${s.id === selectedId ? styles.barSelected : ''}`}
                onClick={(e) => { e.stopPropagation(); onSelect(s); }}
                onDoubleClick={(e) => { e.stopPropagation(); onZoomToSpan(s); }}
                style={{ left, width, borderColor: lane.color }}
              />
            );
          }
          // Sub-agent lane: stack the thinking track on top and the tool track on
          // the bottom so the two tracks never overlap each other.
          const trackCls = s.track === 'thinking' ? styles.barTrackThinking : (s.track === 'tool' ? styles.barTrackTool : '');
          const cls = [
            styles.bar,
            trackCls,
            thin ? styles.barThin : '',
            s.id === selectedId ? styles.barSelected : '',
            s.status === 'running' ? styles.barRunning : '',
            s.status === 'error' ? styles.barError : '',
          ].filter(Boolean).join(' ');
          return (
            <div
              key={s.id}
              data-span-bar
              data-preview={spanTooltip(s)}
              className={cls}
              onClick={(e) => { e.stopPropagation(); onSelect(s); }}
              onDoubleClick={(e) => { e.stopPropagation(); onZoomToSpan(s); }}
              style={{
                left,
                width,
                background: s.status === 'error' ? undefined : lane.color,
              }}
            >
              {thin ? '' : spanLabel(s)}
            </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <div ref={timelineRef} className={styles.timeline} {...previewHandlers}>
      <div className={styles.mainLanes}>
        {mainLanes.map(renderLaneRow)}
      </div>
      {subLanes.length > 0 && (
        <div className={styles.subLanesScroll}>
          {subLanes.map(renderLaneRow)}
        </div>
      )}
      {previewNode}
    </div>
  );
}

export default TimelineView;
