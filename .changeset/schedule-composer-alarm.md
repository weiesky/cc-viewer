---
"cc-viewer": patch
---

Move the scheduled-tasks countdown entry from the left nav rail into the composer toolbar, between the user prompt navigation button and the clear-context button, and switch its glyph from a clock outline to an alarm-clock icon. In the desktop `--terminal` layout with the PTY panel shown (where the composer is not rendered), the terminal toolbar hosts the same entry between UltraPlan and clear-context, with the nav rail kept as a fallback. The button keeps its existing hover/click popover of pending tasks with live countdowns and the modal integration; desktop only.
