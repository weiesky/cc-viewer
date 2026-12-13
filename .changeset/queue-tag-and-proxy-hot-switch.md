---
"cc-viewer": patch
---

refactor(web): queue bubbles no longer tag plain prompts with a [对话] pill — only UltraPlan prompts show the [UltraPlan] badge; the `ui.chatInput.queueTypeChat` i18n key and `.queueBubbleTypeTagChat` style are removed.

fix(web): proxy chip no longer shows stale values across workspace switches — rebound/launch-rebind now force-reload the new workspace's view, `handleLiveProjectsChange` refines to the session value once addressable (PTY falls back to workspace effective), `handleProxyProfileChange` drops last-write-wins adopt and re-reads the server-resolved value after writes, and proxy loading converges on a single dedup'd `_loadProxyProfiles` with an ordered guard plus a `_maintainProxyView` componentDidUpdate backstop; the dead `_proxyActiveByInstance` cache and `globalProxyActiveId`/`proxySessionScoped` state are removed.
