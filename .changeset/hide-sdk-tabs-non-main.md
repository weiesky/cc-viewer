---
"cc-viewer": patch
---

fix(web): hide session-level "Context Usage" and "MCP Status" tabs when the selected entry is not the main agent

In the network/报文 (raw) detail view, the "上下文用量" and "MCP 状态" tabs are session-level content (the whole SDK session), not per-request content. They are now gated on `sdkMode && isMainAgent(request)`, so a SubAgent/Teammate selection no longer shows tabs that do not belong to it; main-agent selections are unchanged. The tab strip's active-key fallback already lands on "Context" when the active tab is hidden.
