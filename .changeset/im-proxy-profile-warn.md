---
"cc-viewer": patch
---

feat(web+server): warn in IM settings when the effective proxy profile is the official Claude login

The IM worker runs on Pi and cannot use the official Claude login (OAuth/Default). The IM platform settings panel now shows an always-on warning (from the server's pre-flight verdict on GET /api/im/:platform/status) when the effective proxy profile is Default / missing / has no baseURL, guiding the user to pick a custom proxy profile under "Advanced settings → Select model".
