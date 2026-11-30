---
"cc-viewer": patch
---

feat(web): active agent card rows show identity avatars instead of a status dot

Each row of the SDK active SubAgent/Teammate card now shows a circular identity avatar in place of the blinking status dot. The card is SDK-gated, so every row — subagent or teammate — uses the teammate portrait pipeline (name-hash background + role SVG); the sub-agent glyph fallback is kept only as defensive dead code (unreachable today). Row avatars never pulse (the header liveDot carries the liveness affordance), pending avatars are dimmed, and the avatar hash input is the teammate's name or the stable task key — never the mutable display title or the localized label — so colors neither flip mid-task nor depend on the UI language.
