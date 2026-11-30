---
"cc-viewer": patch
---

fix(web): compaction watermark line shows only in the last 10% of the window before the threshold

The dashed line on the context usage bar used a fixed 100K-token proximity window, so on a 1M-token window (Opus 4.5) it already appeared at 22% usage. The proximity is now 10% of the window cap: the line stays hidden until usage enters the final stretch below the compaction threshold (e.g. 65% for a 75% rule on any window size). When the window cap is unavailable, the threshold itself is the proximity base.
