---
"cc-viewer": patch
---

fix(server): IM bridge self-heal — DingTalk adapter-owned liveness ping (replaces the leaky SDK keepAlive that could kill the worker), gen-guarded core transport self-heal with backoff + attempts cap (also armed after a failed first connect), and a main-process supervisor that restarts dead/hung/self-heal-exhausted workers — honoring a cross-process user-stop tombstone and stopping managed workers on main shutdown
