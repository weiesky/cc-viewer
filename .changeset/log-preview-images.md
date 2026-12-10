---
"cc-viewer": patch
---

Log-management "Preview" cells now render recognized user-uploaded image references (quoted/bare `/tmp/cc-viewer-uploads/…` paths and `[Image: source: …]` placeholders) as a bare inline SVG icon glyph — currentColor, following the skin's text color, no "[Image]" text — instead of the raw path. Rows whose prompt embeds an image — including single-prompt rows — open a hover popover that renders the image as a click-to-zoom thumbnail alongside the prompt text; a missing file degrades to the same bare icon glyph. The same thumbnail rendering applies in the User Prompts modal's Original and Context modes (Text mode stays plain). The User Prompt Nav previously stripped image markers entirely (hiding that a prompt carried an image); refs are now kept as a sentinel and rendered as the bare SVG icon glyph in the nav list, following the skin/hover color. The chat image component moved to a shared common module.
