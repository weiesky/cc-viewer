---
"cc-viewer": patch
---

fix(web): keep the context-compaction watermark on the blood bar's calibrated window. The dashed threshold line on the input-box blood bar could appear far too early (e.g. already visible at ~23% real usage): its visibility gate and position were computed against the server-reported `context_window_size` (200K for a bare `claude-*` model, 256K for kimi), while the bar's displayed percent divides by the client-calibrated window (e.g. 1M) — three different denominators. Now `computeContextUsage` returns the exact calibrated window alongside the percent, AppHeader passes it down as `contextMaxTokens`, and a new `resolveWatermarkLine` derives both the gate and the drawn position from ONE enabled rule against the same window (the SDK bar's `maxTokens` in SDK mode, the calibrated window on the PTY/fallback path) — so the line only appears once usage is genuinely within the last 10% before the threshold.
