---
"cc-viewer": patch
---

- docs: rename `docs/workspace-create.md` (+`.zh.md`) to `docs/workspaces.md` (+`.zh.md`) since it is no longer limited to create, and add the missing `POST /api/workspaces/stop` section (close-all vs targeted `{project, instanceKey}` close, request/response fields, `killedActive`/`rebound` semantics, 409 ambiguous + `candidates`, 404, 400); README language entries and history links point at the new name
