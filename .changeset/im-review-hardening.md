---
"cc-viewer": patch
---

fix(server+web): IM review hardening — supervisor keeps a stable managed-set so the status poll can no longer defeat dead-worker restarts, and teardown only stops self-spawned workers (no SIGTERM/tombstone for adopted shared workers); IM conversation-record no longer lets an in-flight placeholder's null response wipe the prior reply; manual-inject override is whitelist-validated and target-only overrides validate the override conversation (not the stale routing); inject route decodes the body once (no UTF-8 split corruption); DingTalk socket-churn detection latches across the swap window so sustained churn reaches self-heal
