import React from 'react';
import styles from './AgentLoopModal.module.css';

/**
 * Adaptive time axis for the current viewport. Chooses a "nice" tick spacing in
 * real (ms) time, but positions labels through the shared compression mapping so
 * they stay aligned with the timeline when idle gaps are collapsed. Ticks that
 * fall inside a collapsed gap band are skipped.
 */
function niceStep(spanMs) {
  const targets = [1000, 5000, 10000, 30000, 60000, 300000, 600000, 1800000, 3600000, 86400000];
  const want = spanMs / 5;
  for (const step of targets) if (step >= want) return step;
  return targets[targets.length - 1];
}

function fmtTick(ms, spanMs) {
  const d = new Date(ms);
  if (spanMs >= 86400000) {
    return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  if (spanMs >= 60000) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function TimeAxis({ viewStartMs, viewEndMs, compression }) {
  const toUnits = compression ? compression.toUnits : (ms) => ms;
  const gapBands = compression ? compression.gapBands : [];
  const viewStartU = toUnits(viewStartMs);
  const viewEndU = toUnits(viewEndMs);
  const viewSpanU = Math.max(viewEndU - viewStartU, 1);

  const realSpan = Math.max(viewEndMs - viewStartMs, 1);
  const step = niceStep(realSpan);
  const first = Math.ceil(viewStartMs / step) * step;
  const ticks = [];
  for (let ts = first; ts <= viewEndMs; ts += step) {
    const u = toUnits(ts);
    // Skip labels that land inside a collapsed gap band.
    if (gapBands.some(g => u > g.startUnits && u < g.endUnits)) continue;
    const pct = ((u - viewStartU) / viewSpanU) * 100;
    if (pct < 0 || pct > 100) continue;
    ticks.push({ ts, pct });
  }
  return (
    <div className={styles.axis}>
      {ticks.map((tk) => (
        <span key={tk.ts} className={styles.axisTick} style={{ left: `${tk.pct}%` }}>
          {fmtTick(tk.ts, realSpan)}
        </span>
      ))}
    </div>
  );
}

export default TimeAxis;
