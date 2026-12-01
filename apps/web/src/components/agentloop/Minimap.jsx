import React, { useRef, useCallback } from 'react';
import styles from './AgentLoopModal.module.css';

// Minimum viewport span enforced on minimap draw/resize (ms) — prevents an
// accidental tiny drag from collapsing the main timeline to a degenerate range.
const MIN_SPAN_MS = 500;
// Pixel distance a minimap background drag must travel before it commits as a
// draw-zoom — a smaller movement is treated as an accidental click, not a zoom.
const DRAG_THRESHOLD_PX = 6;

/**
 * Top overview strip (Chrome DevTools minimap): a compressed density view of the
 * whole data range with a draggable/resizable window that drives the main
 * timeline's viewport. All times in epoch ms; positions are percentages.
 *
 * Interactions:
 *   - drag the window body      → pan the viewport
 *   - drag either edge handle   → resize (zoom) the viewport
 *   - drag on empty territory   → draw a new viewport window
 */
function Minimap({ lanes, dataStartMs, dataEndMs, viewStartMs, viewEndMs, compression, onViewChange }) {
  const trackRef = useRef(null);
  const dragRef = useRef(null); // { mode:'move'|'left'|'right'|'draw', startMs, origStart, origEnd }
  const compRef = useRef(compression);
  compRef.current = compression;
  const rangeRef = useRef({ dataStartMs, dataEndMs });
  rangeRef.current = { dataStartMs, dataEndMs };

  const toUnits = compression ? compression.toUnits : (ms) => ms;
  const dataStartU = toUnits(dataStartMs);
  const dataEndU = toUnits(dataEndMs);
  const totalU = Math.max(dataEndU - dataStartU, 1);
  const pct = (ms) => ((toUnits(ms) - dataStartU) / totalU) * 100;
  const widthPct = (s, e) => Math.max(((toUnits(e) - toUnits(s)) / totalU) * 100, 0.2);

  // Map a pointer x position to a data-ms value via the compression inverse.
  const msFromClientX = useCallback((clientX) => {
    const track = trackRef.current;
    if (!track) return rangeRef.current.dataStartMs;
    const comp = compRef.current;
    const toU = comp ? comp.toUnits : (ms) => ms;
    const toM = comp ? comp.toMs : (u) => u;
    const { dataStartMs: ds, dataEndMs: de } = rangeRef.current;
    const sU = toU(ds);
    const tU = Math.max(toU(de) - sU, 1);
    const rect = track.getBoundingClientRect();
    const ratio = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
    return toM(sU + ratio * tU);
  }, []);

  const onMouseMove = useCallback((e) => {
    const d = dragRef.current;
    if (!d) return;
    const { dataStartMs: ds, dataEndMs: de } = rangeRef.current;
    const comp = compRef.current;
    const toU = comp ? comp.toUnits : (ms) => ms;
    const toM = comp ? comp.toMs : (u) => u;
    const cur = msFromClientX(e.clientX);
    if (d.mode === 'move') {
      // Translate in display units (not ms) so crossing a collapsed gap band
      // doesn't overshoot; map the result back to ms for the shared viewport.
      const deltaU = toU(cur) - toU(d.startMs);
      const spanU = toU(d.origEnd) - toU(d.origStart);
      const dsU = toU(ds);
      const deU = toU(de);
      let nsU = toU(d.origStart) + deltaU;
      nsU = Math.max(dsU, Math.min(nsU, deU - spanU));
      onViewChange(toM(nsU), toM(nsU + spanU));
    } else if (d.mode === 'left') {
      // Enforce a minimum window so an accidental tiny drag can't collapse the view.
      const ns = Math.min(Math.max(cur, ds), d.origEnd - MIN_SPAN_MS);
      onViewChange(ns, d.origEnd);
    } else if (d.mode === 'right') {
      const ne = Math.max(Math.min(cur, de), d.origStart + MIN_SPAN_MS);
      onViewChange(d.origStart, ne);
    } else if (d.mode === 'draw') {
      // Draw mode: record the cursor and mark the drag as real once it passes a
      // pixel threshold; the new window is only COMMITTED on mouseup (below), so
      // an accidental hand jitter can't collapse the view to a sliver.
      d.curMs = cur;
      if (Math.abs(e.clientX - d.startClientX) >= DRAG_THRESHOLD_PX) d.exceeded = true;
    }
  }, [msFromClientX, onViewChange]);

  const stopDrag = useCallback((e) => {
    const d = dragRef.current;
    if (d && d.mode === 'draw') {
      // Commit only if the drag exceeded the pixel threshold (a real draw, not a click).
      if (d.exceeded && d.curMs != null) {
        const a = Math.min(d.startMs, d.curMs);
        const b = Math.max(d.startMs, d.curMs);
        if (b - a >= MIN_SPAN_MS) onViewChange(a, b);
      }
      // Below threshold = an accidental click — do nothing (don't zoom).
    }
    dragRef.current = null;
    document.removeEventListener('mousemove', onMouseMove);
    document.removeEventListener('mouseup', stopDrag);
  }, [onMouseMove, onViewChange]);

  const startDrag = useCallback((mode) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = {
      mode,
      startMs: msFromClientX(e.clientX),
      startClientX: e.clientX,
      origStart: viewStartMs,
      origEnd: viewEndMs,
      curMs: null,
      exceeded: false,
    };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', stopDrag);
  }, [msFromClientX, viewStartMs, viewEndMs, onMouseMove, stopDrag]);

  return (
    <div className={styles.minimap}>
      <div ref={trackRef} className={styles.minimapTrack} onMouseDown={startDrag('draw')}>
        {lanes.map((lane) => (
          <div key={lane.id} className={styles.minimapLane} style={{ height: `${100 / Math.max(lanes.length, 1)}%` }}>
            {lane.spans.map((s) => (
              <div
                key={s.id}
                className={styles.minimapBar}
                style={{ left: `${pct(s.startMs)}%`, width: `${widthPct(s.startMs, s.endMs != null ? s.endMs : dataEndMs)}%`, background: lane.color }}
              />
            ))}
          </div>
        ))}
        <div
          className={styles.minimapWindow}
          style={{ left: `${pct(viewStartMs)}%`, width: `${Math.max(pct(viewEndMs) - pct(viewStartMs), 0.5)}%` }}
          onMouseDown={startDrag('move')}
        >
          <div className={`${styles.minimapHandle} ${styles.minimapHandleLeft}`} onMouseDown={startDrag('left')} />
          <div className={`${styles.minimapHandle} ${styles.minimapHandleRight}`} onMouseDown={startDrag('right')} />
        </div>
      </div>
    </div>
  );
}

export default Minimap;
