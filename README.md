<img width="1500" height="100" alt="未标题-2" src="https://github.com/user-attachments/assets/543ecd96-2e2c-43ce-a396-852239eb8932" />



# CC-Viewer

🌐 **Website & feature tour: [weiesky.github.io/cc-viewer](https://weiesky.github.io/cc-viewer/)** — available in 18 languages (e.g. [简体中文](https://weiesky.github.io/cc-viewer/?lang=zh), [日本語](https://weiesky.github.io/cc-viewer/?lang=ja)).

Based on Claude Code, a Vibe Coding tool that distills and accumulates real development experience:

<img width="860" alt="cc-viewer — deploy once, share with every device" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-share.svg" />

English | [简体中文](./docs/README.zh.md) | [繁體中文](./docs/README.zh-TW.md) | [한국어](./docs/README.ko.md) | [日本語](./docs/README.ja.md) | [Deutsch](./docs/README.de.md) | [Español](./docs/README.es.md) | [Français](./docs/README.fr.md) | [Italiano](./docs/README.it.md) | [Dansk](./docs/README.da.md) | [Polski](./docs/README.pl.md) | [Русский](./docs/README.ru.md) | [العربية](./docs/README.ar.md) | [Norsk](./docs/README.no.md) | [Português (Brasil)](./docs/README.pt-BR.md) | [ไทย](./docs/README.th.md) | [Türkçe](./docs/README.tr.md) | [Українська](./docs/README.uk.md)

## Usage

### Prerequisites

* Make sure nodejs 22.19.0+ is installed; [Download and install](https://nodejs.org)
* Make sure claude code is installed; [Installation guide](https://github.com/anthropics/claude-code)

### Install ccv

#### Install via npm

```bash
npm install -g cc-viewer --registry=https://registry.npmjs.org
```

#### Install via Homebrew (recommended for macOS / Linux)

```bash
brew tap weiesky/cc-viewer
brew install cc-viewer
brew upgrade cc-viewer   # use this to upgrade; do NOT use npm install -g to upgrade a brew-installed ccv
```

#### Install via pnpm (global)

```bash
pnpm add -g cc-viewer
pnpm add -g cc-viewer@latest   # use this to upgrade; do NOT use npm install -g to upgrade a pnpm-installed ccv
```

### How to start

ccv is a drop-in replacement for claude — all arguments are passed through to claude while the Web Viewer is launched alongside it.

```bash
ccv                    # == claude (interactive mode)
```

The command I use most often is:

```
ccv -c --d             # == claude --continue --dangerously-skip-permissions
                       # ccv passes through every Claude Code launch argument — feel free to combine them however you like
```

Once started in programming mode, the web page opens automatically.

To start in a specific folder — created when missing — use `--cwd`:

```bash
ccv --cwd my-project     # mkdir -p ./my-project, cd into it, then launch
```

cc-viewer also ships as a native desktop app: [download page](https://github.com/weiesky/cc-viewer/releases)

### SDK mode (headless, `ccv --sdk`)

`ccv --sdk` runs the session through the Agent SDK instead of an interactive terminal — no main PTY, messages are sent from the web UI, and everything else (session logs, streaming typewriter, usage stats) works the same as in terminal mode. The header still exposes a **Terminal** button, but it opens the standalone scratch multi-tab shell (unrelated to the SDK session), not a project PTY.

```bash
ccv --sdk                # headless session; chat from the browser
ccv --sdk -c             # continue the most recent session
ccv --sdk --model sonnet # pick a model
```

Approvals (Bash/Edit/Write/WebFetch/…) pop up in the browser with allow / deny / allow-for-session, and `AskUserQuestion` / plan prompts appear as modals. High-risk commands such as `rm -rf` (deletes files) and `npm publish` are hard-gated by default — even with `--d`; only the explicit **Full auto-approve** permission tier lifts this gate (intended for isolated containers). Requires the `@anthropic-ai/claude-agent-sdk` package (bundled with cc-viewer); falls back to terminal mode if unavailable.

### Choose the Claude executable

On the local CCV page, open **Global Settings → Claude executable** to choose the
Claude Code installation used by CLI, `ccv run -- claude`, and the desktop app.
CCV suggests executables found in CodeFuse, `PATH`, npm, and common native-install
locations. You may also enter an absolute path (or a `~/...` path). The selection
is saved as `claudeExecutablePath` in `~/.claude/cc-viewer/preferences.json` and
takes effect on the next launch.

An explicit selection is authoritative: if it is later missing or not executable,
CCV stops with an error instead of silently launching another version. Clear the
field to restore automatic discovery. For headless setup, write the same absolute
path to `claudeExecutablePath` manually. Executable selection is a machine-local
admin setting and is not exposed to LAN clients. CCV disables Claude Code's
self-updater for processes it launches, so upgrades remain under the control of
the selected installation or its package manager.

### Upgrading to 1.7.0 (log format v2)

Since 1.7.0, logs are stored in a per-session directory format (wire-format v2) instead of single `.jsonl` files — roughly 90% smaller on disk. Existing v1 `.jsonl` files are never modified or deleted; the log dialog lists v2 sessions by default, and a small “View legacy (v1) logs” entry (shown while old files exist) opens a v1 view where they can be viewed, migrated, or deleted. On startup, cc-viewer offers one-click migration when legacy logs are found (strongly recommended when continuing an old conversation with `claude -c`, whose first half lives in the old files). You can also migrate from the terminal:

```bash
ccv convert <project>   # migrate one project
ccv convert --all       # migrate every project
ccv verify <v1-file>    # check a v1 file against its converted sessions
```

A session that fails golden verification is held in `sessions-quarantine/` for inspection instead of failing the whole migration — the other sessions still migrate.

### Logger mode

If you still prefer the native claude tool or the VS Code extension, use this mode.

In this mode, launching `claude` will automatically start a logging process that records request logs to per-session directories under \~/.claude/cc-viewer/*yourproject*/sessions/ (wire-format v2)

Enable logger mode:

```bash
ccv -logger
```

When the console cannot print a specific port, the default first port is 127.0.0.1:7008. If multiple instances exist, ports increment sequentially — 7009, 7010, and so on.

Uninstall logger mode:

```bash
ccv --uninstall
```

### Troubleshooting

If you run into start-up issues, here's the ultimate troubleshooting recipe:
Step 1: Open Claude Code in any directory;
Step 2: Give Claude Code the following instruction:

```
I have installed the cc-viewer npm package, but running ccv still doesn't work properly. Check cc-viewer's cli.js and findcc.js and adapt them to the local Claude Code deployment based on the specific environment. Keep the scope of changes confined to findcc.js as much as possible.
```

Letting Claude Code diagnose the problem on its own is more effective than asking anyone or reading any documentation!

Once the instruction is done, `findcc.js` will have been updated. If your project frequently needs local deployment, or your forked code often runs into installation issues, just keep this file — next time you can simply copy it over. At this stage many projects and companies use Claude Code on server-side hosted deployments rather than on Mac, so I split out `findcc.js` to make it easier to keep tracking upstream cc-viewer source updates.

Note: this app conflicts with claude-code-switch and claude-code-router — there is a proxy contention problem, so make sure you turn off claude-code-switch and claude-code-router when using it. cc-viewer provides built-in proxy hot-reload that can replace them. The hot-switch dialog also supports per-role sources — Main Agent, Sub-Agents and Teammates can each use a different proxy profile (default: follow the Main Agent); when the Main Agent uses the built-in Default with the official endpoint, role assignment stays hidden and dormant.

### Other helper commands

See:

```bash
ccv -h
```

### Silent Mode

By default, `ccv` runs in silent mode when wrapping `claude`, keeping your terminal output clean and consistent with the native experience. All logs are captured in the background and can be viewed at `http://localhost:7008`.

Once configured, just use the `claude` command as usual. Visit `http://localhost:7008` to open the monitoring UI.

## Features

### Scheduled tasks

Open **Scheduled tasks** from the (+) menu (chat input bar or terminal toolbar) to run a prompt on a schedule: a preset (hourly / daily / weekdays / weekly), a custom 5-field cron, or a one-off time. Each task either **injects the prompt into the current live session** (queued while busy, exactly as if you typed it) or **spawns a fresh isolated headless session** (SDK mode only) with a clean context. The task prompt reuses the UltraPlan input panel: pick an expert template tab (empty template by default, no wrapper) and paste/upload attachments — the wrapper and quoted paths are assembled at fire time.

Task definitions and scheduling state live in `preferences.json` (the `scheduledTasks` key) and run history (last 20 per task) in `scheduled-task-runs.json` under the cc-viewer data dir, scheduled in the server's local timezone with a small per-task jitter to avoid on-the-hour stampedes. The server ticks every 10s and claims each fire under a cross-process file lock, so parallel instances / Electron tabs never double-fire. After a restart or a sleep it catches up the single most recent missed run within 7 days (earlier misses are recorded as `missed`, never back-filled one by one).

You can **Run now**, pause/resume, delete, and see the last 20 runs (an isolated-session run can jump straight to its session). Fires are silent (the message just appears in the conversation); completions and failures surface as a toast. Note: a task only fires while `ccv` is running, and the scheduler does not run in a workspace-management (unbound) process.

### Context compaction settings

Open **Context compaction** from the (+) menu to manage a list of compaction rules, each with a title, a custom script, a trigger threshold (a percentage of the context window, or an absolute size in K tokens), and an **execution timing**. When a turn-end check finds context usage above a rule's threshold, the timing decides what happens: **Ask the user** floats a bubble above the composer and `/compact <script>` is injected only after you click **Compact now**; **after 30s / 3min** shows the same bubble with a countdown and runs automatically when it ends (paused while hidden); **automatically** injects without any bubble. A built-in "default compaction rule" (70% / ask-the-user) is always present — it can't be deleted, but everything else (title / script / threshold / enabled / timing) is editable — and a dashed watermark line marks its threshold on the context usage bar once usage comes within 100K of it. Manual compaction and all reminder rules run while idle and never request an automatic continuation. Rules live in the `contextCompaction` key in `preferences.json` and follow the per-project preference scope like any other preference (a project fork can override them), and work in both SDK and PTY modes. The trigger is hardened against flapping: an over-limit reading is clamped (not fatal), hysteresis re-arms only after usage drops back below the line, a successful injection cools down for a few turns, and repeated failures open a circuit breaker.

**Automatic compaction** defaults to **90% of the current context window**. Use the gear next to **Context Compaction Settings** to choose a percentage or a fixed number of thousands of tokens (K). The dialog shows whether changes apply to the current project's independent settings or to all projects using global settings. For example, 90% is 180K for a 200K window and 900K for a 1M window. This threshold operates independently of reminders, even with the viewer closed. After each successful main-agent API call, the server checks the full context, including tool results, cached input and the latest output. At the threshold it interrupts the current turn and runs the project's default script without confirmation. Only a confirmed forced compaction can resume interrupted work. Stop, session changes, errors and timeouts cancel the continuation. The model is asked to check previous tool results before acting again. Interruption cannot undo tool side effects.

### Programming mode

After launching with ccv you'll see:

<img height="765" width="1500" alt="image" src="https://github.com/user-attachments/assets/ab353a2b-f101-409d-a28c-6a4e41571ea2" />

You can view the code diff directly right after an edit:

<img height="728" width="1500" alt="image" src="https://github.com/user-attachments/assets/2a4acdaa-fc5f-4dc0-9e5f-f3273f0849b2" />

While you can open files and code by hand, that's not recommended — that's the old-school way!

### Code search

The File Explorer panel header includes a VS Code-style **Search across files** toggle (the magnifier button, next to Refresh). Click it to open the search view right below the file tree in the same panel; click again to close. Type a keyword or regular expression and get matches grouped by file with the matched text highlighted; click a result to jump straight to that line with the match selected (the tree expands to reveal the file too). The usual toggles are there — **Match Case**, **Match Whole Word**, **Use Regular Expression**, and a "…" expander for **files to include / exclude** globs. Search is scoped to the current project and honors `.gitignore` (it uses [ripgrep](https://github.com/BurntSushi/ripgrep) when it's installed for speed, and falls back to a built-in scanner otherwise, so there's nothing extra to install).

You can also **replace across files**: expand the replace row (the chevron next to the search box), and each match shows an inline before/after preview. Replace a single match, all matches in one file, or everywhere (replace-all asks for confirmation first). Regex mode supports `$1`/`$&` capture-group substitution. Replacements write directly to disk — files with unsaved edits open in the viewer are skipped, and there's no built-in undo, so lean on version control to revert.

### Mobile programming

You can even scan a QR code and code from a mobile device:

<img height="1460" width="3018" alt="image" src="https://github.com/user-attachments/assets/8debf48e-daec-420c-b37a-609f8b81cd20" />

<img height="790" width="1700" alt="image" src="https://github.com/user-attachments/assets/da3e519f-ff66-4cd2-81d1-f4e131215f6c" />

Everything you imagined about mobile coding — plus a plugin mechanism: if you need to customize for your own coding habits, stay tuned for plugin hook updates.

### Password protection

By default, remote (LAN) access requires the `?token=` query that ccv prints at startup. As an alternative that's friendlier to share, scan, or bookmark, you can turn on **password login**:

* Start with `ccv --usePassword` to enable it immediately. A bare flag auto-generates a 6-character password (uppercase letters + digits) and prints it to the console; `ccv --usePassword=<your-password>` sets a specific one. The password is shown in uppercase but matched case-insensitively at login, so it's easy to type on a phone.
* The machine that opens ccv on `127.0.0.1` is the **admin**: it never needs a password and is the only one allowed to view or change it. Open the QR-code popover — directly below the QR you can enable protection, edit/copy the password, or turn it back off.
* Remote devices opening the LAN URL (without a token) are shown a minimal password page; entering the correct password sets an `HttpOnly` cookie and the page refreshes into the app. The existing `?token=` URL keeps working in parallel.
* An **empty password means no protection at all** — it is allowed, but the admin UI shows a clear security warning.
* **Global default + per-project override:** by default one password covers every project. From the QR popover the admin can switch between **This project** and **Global** — set a project-specific password that overrides the global default for that project only, or remove the override to inherit the global setting again. (A disabled project override means "no protection for this project", which is different from removing it.)
* The on/off state is persisted alongside your other settings in cc-viewer's `preferences.json` — a global `auth` key plus an optional `authByProject` map (file mode `0600`). The password itself is **not** kept there: it is encrypted at rest (AES-256-GCM) in `credentials.json` under the same data root, with the machine-local key in `master.key` (both mode `0600`). The login cookie is tied to the per-launch token, so restarting ccv requires remote devices to log in again.

### Container / cloud deployment (remote admin)

cc-viewer works in a single container or on a cloud host where you reach the UI from a remote browser. The main process binds `0.0.0.0` by default, so once you map the port you can open it from anywhere.

* **An authenticated remote client is an admin.** Once a remote browser gets in — via the `?token=` URL printed at startup, or via password login (`ccv --usePassword`) — it can use **all** management features: configuring and starting the DingTalk/IM integrations, managing skills, voice packs, project preferences, and the auth/password settings. You no longer need to be on `127.0.0.1` to save IM credentials or start the worker.
* **Empty-password mode is NOT admin.** If you enable password login with an empty password (explicitly "no protection"), remote clients get *read* access but are **not** admins — destructive/admin actions (deleting skills, changing the password, adjusting retry/proxy config that multiplies your paid upstream spend) still require a real credential or a loopback connection. An empty password never opens the write surface to the whole network.
* **Plaintext secrets stay on the host.** The IM/DingTalk status endpoint tells a remote admin the process/connection state (so the UI can show "connected"), but plaintext app secrets are only ever returned to a loopback (`127.0.0.1`) client.
* **Internal machine bridges stay loopback-locked.** The hook/notify channels the local `claude` process uses (turn-end, session-start, task-event, stream chunks) still require a loopback peer plus the per-boot internal token — remote admins cannot reach them.
* **IM workers stay on `127.0.0.1`.** Each DingTalk/IM worker binds loopback inside the container; the main process probes it over `127.0.0.1`. In a single container this needs no extra setup.
* **Security recommendations for a public/cloud deployment:** enable password login (or keep the random `?token=` URL secret), and put the instance behind a reverse proxy that terminates HTTPS. The proxy must preserve the original `Host` header (and should set `X-Forwarded-Proto`): WebSocket upgrades and management write endpoints validate the browser `Origin` against `Host`, so a proxy that rewrites either header will get those requests rejected. Persist the log/settings directory by mounting a volume at the path pointed to by `CCV_LOG_DIR` (default `~/.claude/cc-viewer`) so your preferences, auth password, and IM credentials survive container restarts.
* **Reverse-proxy note:** access control is based on the socket peer address (`X-Forwarded-For` is deliberately not trusted, to prevent spoofing). This does not affect remote admins — they authenticate by token/password, not by IP. It only means "same-container" detection relies on a real loopback connection.

* **Design doc:** how local config maps to a cloud database and the cloud-sync model (cloud-authoritative, local read-only fallback) is described in [Config Convergence & Cloud-Sync Advisory](./docs/config-cloud-sync.md) ([中文](./docs/config-cloud-sync.zh.md)). This is a proposal, not yet implemented.
* **Reverse-proxy base URL:** when the platform maps the port to a public URL with a path prefix (e.g. `https://host.example.com/proxy/api/v1/session/{token}`), set `CCV_BASE_URL` to it — prefix routing, WebSocket upgrades, Host allowlisting, and the share/QR links all follow automatically. See [Deploying behind a reverse-proxy URL](./docs/base-url.md) ([中文](./docs/base-url.zh.md)).
* **Remote prompt injection:** `POST /api/remote-prompt` lets an external script/agent write a prompt into a running session (by `project` / `sessionId` / `instanceKey`), either queued (`btw`) or interrupting (`force`). See [Remote prompt injection](./docs/remote-prompt.md) ([中文](./docs/remote-prompt.zh.md)).
* **Assistant-text stream (SSE):** `GET /api/external/assistant-stream?session=<uuid>` or `?project=<name>` lets a third party subscribe to mainAgent assistant text in real time (history replay then live). See [Assistant stream](./docs/assistant-stream.md) ([中文](./docs/assistant-stream.zh.md)).
* **Create workspace:** `POST /api/workspaces/create` (the HTTP mirror of `ccv --cwd`) creates a folder `${projectName}` under the workspace base (`CCV_WORKSPACES_ROOT`, default `~/cc-viewer-workspaces`), registers it, and spawns a child with that folder as its cwd — create + open, broadcasting `workspace_started`. See [Create workspace](./docs/workspaces.md) ([中文](./docs/workspaces.zh.md)).


### Model-specific system prompts

The **Edit System Prompt** modal (hamburger menu → Edit System Prompt) is tabbed:

* **Default** tab: writes `CC_SYSTEM.md` (override) or `CC_APPEND_SYSTEM.md` (append) into the workspace, injected on the next ccv launch.
* **Model tabs**: add a model by name (`opus`, `Gemini3`, …) in **Global** (`~/.claude/cc-viewer/system_prompt/`) or **Workspace** (`<project>/system_prompt/`) scope; each tab has its own Append/Override switch and preview. Matching first pins the model family in the resolved model ID (the name must match the family, ignoring case and any vendor prefix like `vendor/`); the version only ranks entries within a family and never blocks a match, so `opus` matches `claude-opus-4-8[1m]` and a `deepseek-v4-flash` entry still applies to `vendor/DeepSeek-V4.1-Flash-1017`. Workspace beats global, longest name wins, a matched entry fully replaces the Default files.
* **Built-in presets**: tuned system prompts deeply adapted to the Kimi, DeepSeek, Qwen, and GLM families — injected automatically when the resolved model matches and no entry of yours does (your files always win). Disable one via its tab's ×.
* The system text follows hot-switched main models mid-session, pinned per session+model (KV-cache busted once at the switch). Saving a tab empty deletes the entry. Set `CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` to disable all auto-injection, or `CCV_DISABLE_LIVE_SYSTEM_PROMPT=1` to disable only the mid-session follow.

**Continuing a session from the terminal:** `claude -c` / `claude -r` only keep the injected system prompt (and therefore the prompt-prefix KV cache) when the request goes through ccv. The shell hook installed by `ccv -logger` routes terminal `claude` calls through ccv — it takes effect in **new terminals** (or after sourcing your rc file). If you bypass it (hook missing, or invoking the claude binary directly), the resume launches with a different system text: the prefix cache is fully rewritten once (it re-warms on the next request; the detection is logged to the browser console). Cache entries also expire ~5 minutes after the last request regardless. When in doubt, continue sessions from the panel's continue entry, which always re-injects the full launch arguments.

### Logger mode (view the complete Claude Code session)

<img width="860" alt="cc-viewer — wire-level capture and packet decomposition" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-proxy.svg" />

* Captures every API request from Claude Code in real time, guaranteeing the raw payload rather than a censored log (this matters a lot!!!)
* Automatically identifies and labels Main Agent and Sub Agent requests (subtypes: Plan, Search, Bash)
* MainAgent requests support Body Diff JSON, showing only the diff against the previous MainAgent request (only changed/added fields) in a collapsed view
* Each request inlines Token usage stats (input/output tokens, cache creation/read, hit rate)
* Compatible with Claude Code Router (CCR) and other proxy scenarios — falls back to matching requests by API path pattern

## License

MIT
