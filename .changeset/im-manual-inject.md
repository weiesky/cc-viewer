---
"cc-viewer": patch
---

feat(web+server): manual message inject in the IM 对话记录 composer (POST /api/im/:platform/inject, synthetic inbound riding the real pipeline; reply really sent to the chat), and fix Pi-worker turns no longer landing in the v2 session log (对话记录 froze at the SDK→Pi switch) via a CCV_IM_PLATFORM-gated metadata.user_id + mainAgent stamp on the logged copy
