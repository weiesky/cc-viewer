---
"cc-viewer": patch
---

feat(server): persist the IM last-inbound routing to IM_<id>/im-last-inbound.json so the 对话记录 manual inject works after a worker restart with no real inbound yet (same conversation, not a side channel); inject also accepts an explicit target override
