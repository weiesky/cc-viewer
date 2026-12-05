---
"cc-viewer": patch
---

feat(cli): add `--cwd <dir>` launch option. ccv now starts inside the given directory — `~/` is expanded (bare `~` included), and missing directories are created recursively before launch (equivalent to `mkdir -p <dir> && cd <dir> && ccv`; other relative-path flags such as `--user-avatar` then resolve against the target, matching the cd-first model). The switch happens before anything captures `process.cwd()`, so the viewer project binding, PTY/SDK spawn cwd, workspace registration, and updater restart all point at the target directory. Flag scanning stops at the first literal `--`, so `ccv run -- <tool> --cwd …` keeps the wrapped tool's own flag. Existing directory permissions are never modified; an existing non-directory path or a filesystem root is rejected with a clear error. Documented in `cli.help` (zh/en/zh-TW; other locales fall back to English) and README.

Coverage: `cli-cwd.test.js`.
