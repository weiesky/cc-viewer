---
"cc-viewer": patch
---

fix(web): the split (side-by-side) diff view no longer truncates each line into its own per-row scroller with a grey scrollbar, and the two panes scroll together. Each pane (old file left, new file right) is now ONE continuous horizontal scroll container holding the whole file, so long lines overflow the pane instead of being clipped per-row; the two panes' horizontal and vertical scroll are synced 1:1 (clamped) via a value-based WeakMap echo guard (the previous timed boolean guard let the async echoed scroll event slip through and fought sustained scrolling). The "expand N lines" gap bars are now an independent overlay spanning both panes: they follow the rows' vertical position but ignore horizontal scroll, and they no longer clip past the first viewport (the overlay no longer self-clips; the container does). Wheeling over a bar forwards to the pane, and the line-number gutter stays pinned with a separating border.
