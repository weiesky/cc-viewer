---
"cc-viewer": patch
---

- refactor(server+web): converge session-identity terminology — internal renames only, no behavior or wire/disk format change. Server: `listSessionIds` → `listSessionDirNames` (it returns directory names), `parseV2Ref().sessionId` → `.dirName`, and directory-name locals (`sid` → `dirName`) across session-list/stats-worker/log-zip/convert/verify/resume-list, so the on-disk dir name is never confused with the wire session UUID. Client: the timestamp-based pin identity is renamed off the wire-sessionId namespace — `vm.currentSessionId` → `currentStableId`, `entry._sessionId` → `_stableId`, `pinnedSessionTs` → `pinnedStableId` — making the two identity spaces (wire UUID vs ts stableId) explicit. Wire/API/disk fields (`meta.sessionId`, `?sid`, SSE `sessionId`, `shard.sid`, `pinnedSessionId`, `sessionUuid`, `v2:<project>/<dirToken>`) are unchanged. Coverage: `v2-convert.test.js`, `v2-adapter.test.js`, `session-manager.test.js`, `response-thinking.test.js`.
