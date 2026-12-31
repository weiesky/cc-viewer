# cc-viewer

## 1.9.59

### Patch Changes

- 48e74a5: Show original workspace names and use path-based keys for names that used to lose characters. Preserve scheduled tasks, queued prompts, and uniquely attributed proxy selections. Check the proxy before sending if an old configuration was shared. Existing underscore-keyed logs stay in their original directories.

## 1.9.58

### Patch Changes

- Replay a model animation when you click a MainAgent avatar. Bailing now picks a random eye and uses matching logo colors across themes. DeepSeek dives stay behind the waterline in Safari.

## 1.9.57

### Patch Changes

- a74c295: Update Pi for the CLI and desktop app to pick up the Windows process launch fixes in cross-spawn. Refresh proxy-addr, Vite, tar and shell-quote to address critical dependency advisories.
- a74c295: Update networking, archive and messaging dependencies for the CLI and desktop app. Refresh Electron, Markdown sanitization and optional MCP integrations to address high-severity dependency advisories.

## 1.9.56

### Patch Changes

- 028a88e: Animate the DeepSeek, Kimi, Qwen, GLM and Bailing logos in multiple stages during chat. Bailing uses a color loading indicator and a monochrome streaming avatar. Completed messages keep a static logo.
- 5054299: Stream large session logs in the stats worker, validate incremental updates and release unused project statistics.

## 1.9.55

### Patch Changes

- b1ae4a3: Use a human portrait for missing or broken user photos and a robot for unknown models. Both share the teammate entrance animation and support reduced motion.
- 77e68a1: Reduce repeated history reads and retained memory. Add optional worker and native snapshot lookup paths with JavaScript fallback. Keep live updates consistent across cold loads, late completions and paged history. Stream large histories with bounded replay concurrency.
- 5ba540e: Preview CSV files in a virtualized table with search, line links and a source editing mode. Animate Kimi, DeepSeek, GLM and Qwen logos during loading and streaming, respecting reduced motion.
- f5e2b95: Remove excess space to the right of truncated tool summaries in standalone chat bubbles.
- b1ae4a3: Show monochrome robot portraits for subagents in chat, active tasks and role filters. Search and planning agents have distinct silhouettes, and general agents keep a consistent robot for each spawn.
- a43f7a1: Refresh all 17 teammate avatars with original animal portraits, a brief bounce and a sparkling ripple in each teammate's color. Preserve role assignments and respect reduced motion.
- 42bcea8: Fill the gap in workspace tab loading rings with a lighter shade of the spinning arc.

## 1.9.54

### Patch Changes

- 900bfad: Fix long pauses when opening and scrolling Markdown files with many code blocks in a tabbed workspace. Keep the full conversation and rich text editor available.

## 1.9.53

### Patch Changes

- e1325b2: Use browser-style tabs and a rounded workspace from the first live project. Keep the workspace in place as projects open and close, and align Electron's menu and native tab strip with the navigation rail.
- 1654ae1: Configure compaction as a percentage of the context window (default 90%) or a fixed token count in K. Enforce this threshold on the server and resume interrupted Claude Code work only after a successful forced compaction. Manual compaction and reminder rules stay independent.
- 2e7dbcb: feat(web+server): inline PDF preview in the file viewer — clicking a .pdf now opens a lazily-loaded pdf.js canvas viewer (offscreen renderer worker, viewport-lazy page rendering via IntersectionObserver, zoom/fit-width/page navigation, loading progress) instead of a download placeholder; CJK CMaps, standard-14 fonts and wasm image decoders (CCITT/JBIG2/JPEG2000/ICC) are bundled so CJK text and scanned documents render. Encrypted/corrupt/oversized PDFs fall back to a clear message plus download. Server serves .mjs/.wasm/.bcmap/.pfb assets with correct MIME types so the pdf.js module worker and decoders load. Requires Chrome 145+ / Safari 26.2+ (pdf.js v6 modern build); older browsers get the download fallback.

## 1.9.52

### Patch Changes

- ce5b342: fix(web): IM conversation-record display gaps — stop in-flight placeholder entries from collapsing the transcript on every mid-turn reload (a batch merge guard that blocks bare delta placeholders but still admits known-full checkpoint placeholders so a new session's first turn stays visible), render role:system notes, and make empty thinking read-only (no interactive "enable thinking summaries" button inside the read-only drawer)
- ce5b342: fix(web): render the IM conversation-record modal's final assistant reply — the terminal reply (stop_reason end_turn) lives only on `session.response.body.content` (the v2 conversation store never records it), so the modal showed thinking + tool chips but no text; the last session now always appends it (text + non-empty thinking, tool_use hidden)
- f31781a: feat(server): persist the IM last-inbound routing to IM_<id>/im-last-inbound.json so the 对话记录 manual inject works after a worker restart with no real inbound yet (same conversation, not a side channel); inject also accepts an explicit target override
- f31781a: feat(web+server): manual message inject in the IM 对话记录 composer (POST /api/im/:platform/inject, synthetic inbound riding the real pipeline; reply really sent to the chat), and fix Pi-worker turns no longer landing in the v2 session log (对话记录 froze at the SDK→Pi switch) via a CCV_IM_PLATFORM-gated metadata.user_id + mainAgent stamp on the logged copy
- f31781a: fix(server+web): IM review hardening — supervisor keeps a stable managed-set so the status poll can no longer defeat dead-worker restarts, and teardown only stops self-spawned workers (no SIGTERM/tombstone for adopted shared workers); IM conversation-record no longer lets an in-flight placeholder's null response wipe the prior reply; manual-inject override is whitelist-validated and target-only overrides validate the override conversation (not the stale routing); inject route decodes the body once (no UTF-8 split corruption); DingTalk socket-churn detection latches across the swap window so sustained churn reaches self-heal
- c711efd: fix(server): IM bridge self-heal — DingTalk adapter-owned liveness ping (replaces the leaky SDK keepAlive that could kill the worker), gen-guarded core transport self-heal with backoff + attempts cap (also armed after a failed first connect), and a main-process supervisor that restarts dead/hung/self-heal-exhausted workers — honoring a cross-process user-stop tombstone and stopping managed workers on main shutdown
- da51917: fix(web): render .mjs/.cjs as JavaScript in file detail (syntax highlight, icon, diff, tool output); retune code syntax palette to VS Code Dark+ (dark theme) and GitHub Light (light theme)

## 1.9.51

### Patch Changes

- 52ea29a: feat(web): add a draggable divider between the entry tree and the detail pane in the archive preview. The tree column defaults to a fixed 280px with the rest going to the detail; a dragged width is persisted in localStorage (`cc-viewer-archive-tree-width`) and shared by every archive. Drag-time updates write only the `--archive-tree-w` CSS variable (no 2000-row re-render) and commit on release; the applied width is clamped live (160px floor, at most min(70%, container - 225px)) so narrow hosts shrink the tree before the detail. The ≤640px stacked layout is unchanged and hides the sash. New i18n key `ui.archive.resizeTree` (18 locales); geometry is unit-tested via `clampArchiveTreeWidth` in utils/splitDragCalc.js.
  
  fix(web): keep the chat drag-mask from getting stuck when a file is dropped on a control that swallows the drop to refuse an upload (like the new sash). AppBase's document-level `drop` reset listener now runs in the capture phase so a target's `stopPropagation()` can no longer block it.
- bd12dbb: feat(web+server): add an "Extract Here" context-menu item for .zip files in the file explorer (sidebar + file-browser modal). The new `POST /api/extract-archive` route streams the archive next to itself with yauzl and refuses to overwrite: any disk or in-archive conflict aborts before a single byte is written (409 + zip-relative conflict list). Extraction is hardened against zip-slip (NFKC + per-segment rules incl. Windows trailing dot/space and drive letters), symlink entries, symlinked ancestors inside the destination, encrypted entries, and zip bombs (declared-size precheck + streamed byte counting; 5000 entries / 8MB per entry / 32MB total / 100MB archive caps). Non-UTF-8 (GBK) entry names are decoded correctly. The menu item renders for .zip files only (hidden in target mode); the server replies with machine codes that the client maps to localized toasts.
- ec12ee3: feat(web): opening an archive from the Git Changes panel now shows the archive preview instead of a meaningless git text diff. A single click on a `.zip`/`.tar.gz`/etc. previously landed in the diff view, which could only render the binary as "binary file (no diff available)". Desktop routes it through the `opensInFileViewer` whitelist (now including `archive`) to `FileContentView` → `ArchivePreview` (entry tree + draggable detail split); the mobile Git diff screen short-circuits its `/api/git-diff` fetch for archives and renders the same `FileContentView`.
- 428517e: fix(web): the chat bubble for a slash-command invocation now keeps the user's prompt. The classifier previously read only `<command-name>` and dropped the sibling `<command-args>`, so a skill call like `/review fix the bug` rendered as just `/review`. `classifyUserContent` now appends the trimmed args from the same text block to the command name (single ASCII space, no colon), e.g. `/review fix the bug`; absent or whitespace-only args keep the bare name, and args containing `<`/`>` are preserved. Custom skills show the literal text; builtin commands keep their localized label with the args appended. `/clear` and `/compact` carry no args, so their dedicated checkpoint/continuation detection is unaffected.
- 3189b43: fix(web): the split (side-by-side) diff view no longer truncates each line into its own per-row scroller with a grey scrollbar, and the two panes scroll together. Each pane (old file left, new file right) is now ONE continuous horizontal scroll container holding the whole file, so long lines overflow the pane instead of being clipped per-row; the two panes' horizontal and vertical scroll are synced 1:1 (clamped) via a value-based WeakMap echo guard (the previous timed boolean guard let the async echoed scroll event slip through and fought sustained scrolling). The "expand N lines" gap bars are now an independent overlay spanning both panes: they follow the rows' vertical position but ignore horizontal scroll, and they no longer clip past the first viewport (the overlay no longer self-clips; the container does). Wheeling over a bar forwards to the pane, and the line-number gutter stays pinned with a separating border.

## 1.9.50

### Patch Changes

- 9993d8a: docs(content): sync tool concept docs with Claude Code 2.1.346 — add 17 new tool docs (PowerShell, WaitForMcpServers, RefreshMcpTools, McpEvents, SearchSkills, SearchPlugins, propose_skills, ShowOnboardingRolePicker, ShareOnboardingGuide, SubagentHandback, OfferChromeSetup, DeferredToolPlaceholder, SendToProjectContext, set_goal, ArtifactData, ArtifactComments, ArtifactCheck) in all 18 locales, expanding the in-app tool catalog from 57 to 74 tools; annotate 8 legacy tool docs with removal/rename/default-set notes; widen the /api/concept doc-name validation to allow underscores (snake_case tools).

## 1.9.49

### Patch Changes

- 498504f: feat(web): re-home Project Stats from the hamburger menu to a bottom-right [历史累计] entry in the token-stats (ring) hover popover, and replace the 400px side drawer with a near-fullscreen modal (1100px capped content column, responsive summary grid, centered loading/empty states). The hamburger item is removed (persisted pins become inert); the footer is appended by AppHeader's renderTokenStats and closes the popover before opening the modal.
- c1a55e1: feat(web): queue bubbles show a [UltraPlan]/[对话] type tag pill, lazy image thumbnails with a hover (click on touch) preview popover, and paperclip file chips with a +k overflow chip instead of the raw flattened text (attachment paths and the UltraPlan template wrapper are stripped from the visible body via the new summarizeQueuedPromptForDisplay projection; the edit path stays byte-lossless).
- ae848c8: refactor(web): queue bubbles no longer tag plain prompts with a [对话] pill — only UltraPlan prompts show the [UltraPlan] badge; the `ui.chatInput.queueTypeChat` i18n key and `.queueBubbleTypeTagChat` style are removed.
  
  fix(web): proxy chip no longer shows stale values across workspace switches — rebound/launch-rebind now force-reload the new workspace's view, `handleLiveProjectsChange` refines to the session value once addressable (PTY falls back to workspace effective), `handleProxyProfileChange` drops last-write-wins adopt and re-reads the server-resolved value after writes, and proxy loading converges on a single dedup'd `_loadProxyProfiles` with an ordered guard plus a `_maintainProxyView` componentDidUpdate backstop; the dead `_proxyActiveByInstance` cache and `globalProxyActiveId`/`proxySessionScoped` state are removed.
- 7f91979: fix(server): keep a workspace's session-pick (session proxy hot-switch) from being silently reverted to the workspace default on restart. The pick is seeded into the live session as a 'seed'-origin binding, so the next `_loadProxyProfile` → reconcile (fired by the boot-time profile.json vault-migration rewrite ~1.5s after start) re-aligned it back to the workspace default file (active-profile.json), resurrecting the stale choice. The pick is now pinned (origin 'user') onto the active session right after each reconcile, so reconcile can never overwrite it again; workspaces without a pick keep the existing seed self-heal semantics.

## 1.9.48

### Patch Changes

- f83e16a: fix(web): keep the context-compaction watermark on the blood bar's calibrated window. The dashed threshold line on the input-box blood bar could appear far too early (e.g. already visible at ~23% real usage): its visibility gate and position were computed against the server-reported `context_window_size` (200K for a bare `claude-*` model, 256K for kimi), while the bar's displayed percent divides by the client-calibrated window (e.g. 1M) — three different denominators. Now `computeContextUsage` returns the exact calibrated window alongside the percent, AppHeader passes it down as `contextMaxTokens`, and a new `resolveWatermarkLine` derives both the gate and the drawn position from ONE enabled rule against the same window (the SDK bar's `maxTokens` in SDK mode, the calibrated window on the PTY/fallback path) — so the line only appears once usage is genuinely within the last 10% before the threshold.
- 830b1ea: style(web): move the "Set as global default" action into the role-assignment header row. It was a full-width text button with a trailing explanatory note at the bottom of the proxy modal; it is now a small grey button at the right end of the "Role assignment" title row, and the note is dropped (along with the now-unused `ui.proxy.globalDefaultHint` i18n entry).
- 9073cfc: feat(web+server): re-edit queued prompts in place. Each busy-queue bubble gains a hover-revealed pencil button (before the × remove button; always visible on touch) that opens a re-edit popup. Plain prompts get a textarea with a removable/addable attachment strip; UltraPlan prompts get the shared tabbed UltraplanPanel (expert tab switcher) embedded in the modal. A new `queue-edit` WS verb updates the queued text in place — preserving FIFO position, id and ts — in both the PTY (`chat-queue.update`) and SDK (`sdk-manager.updateQueued`) backends, re-sanitizing/capping like enqueue and refusing the dispatch slot, with a directed `queue-edit-rejected` ack on refusal. Because the queue stores only the flattened send text, a new pure module (`queueEditDraft`) parses attachment path tokens back into chips and recovers the UltraPlan variant/prompt/files (byte-preserving the custom-expert template snapshot so a deleted/edited expert never silently alters the queued prompt), then re-flattens on save via the same `composeOutgoingText`/`buildLocalUltraplan` helpers used at enqueue time for byte-exact round-trips.
- 830b1ea: fix(server): persist the SDK proxy hot-switch so a restart no longer resurrects a stale proxy. Session-scope hot-switching used to write only the in-memory binding ("IN-MEMORY ONLY"), while the read side (startup/seed) prefers the workspace `active-profile.json` — so an SDK switch never reached disk and the next launch restored the stale value ("I picked kimi, why is it kimi2 now?").
  
  A session POST now writes the choice to a dedicated per-workspace slot `<LOG_DIR>/<projectKey>/session-pick.json` — NOT the workspace default file. Only fresh sessions read it at seed time (pick > workspace default > global default), so the switch persists across restart WITHOUT re-aligning the running seed-origin sibling sessions (which the workspace default file's reconcile would otherwise hot-switch, breaking live-session isolation). A main-only switch omits `roles` so the stored role assignments are kept. The response gains a `persisted` boolean; the frontend shows a light notice when the switch is in-memory-only (disk full / IM mode / no resolvable instance). IM workers skip (their workspace file is a boot projection of the platform config). The owning workspace resolves from the registry's `workspace` tag, falling back to a new `sdk-manager.getSessionProjectKey(instanceKey)` lookup.
- 72b54f1: Fix turn-scope case①: two same-basename workspaces in DIFFERENT directories (e.g. /a/work bound + /b/work foreign) no longer share one turn/streaming bucket — producers are now distinguished by cwd (normalizeProducerScope / scopeKeyForEntry / _resolveScopeForHookPayload compare the producer cwd to the bound cwd; a foreign producer keeps project+instance instead of folding to the shared '' singleton). The busy probe then separates the two tabs' running state, so a foreign workspace's tab dot no longer cross-lights with the bound workspace's. The workspace close-reaper also passes cwd, so closing a foreign same-basename instance reaps its own `work\0inst` bucket instead of wiping the bound '' bucket. The busy probe's rebind-residue scan only matches the bound workspace's OWN live instances — this avoids a foreign reverse cross-light, at the cost of a brief under-report when a rebound workspace's own bare-name project-level residue bucket reads idle until its turn ends. Single-workspace behavior is byte-identical: the bound MAIN (cwd equal) still folds to the legacy '' singleton. Deferred (known limitations): the bound SAME-CWD twin (cwd equal, only instanceKey differs) still shares the '' bucket — distinguishing it would move the bound MAIN out of the singleton that legacy readers depend on, and there is no PTY primary resolver; live broadcast still cross-lights between same-basename viewers (bound viewers carry no instance stamp, bound frames carry no instance) — that needs a broadcast-core bound-primary stamp, deferred; cwd compares are lexical (path.resolve + trailing-slash strip), so a symlinked/aliased bound cwd (e.g. macOS /tmp vs /private/tmp) can misclassify the bound MAIN as foreign for its first turn (self-heals at Stop); and the chat-queue READ probe's anchor fallback picks the first live same-basename record (the MUTATING queue-suppress clear uses an exact-only cwd hint to avoid it). Coverage: `scope-router.test.js`, `live-processes-busy.test.js`, `hook-instance-resolve.test.js`, `live-processes-close.test.js`, `pty-session-resolve.test.js`, `compact-inject-wiring.test.js`.
- 72b54f1: Fix the turn-scope START/STOP mismatch (bug②) that left a turn bucket stuck `active` forever — the permanent "working" spinner a same-cwd twin's first turn could leave behind. The Stop-hook route now forwards the payload's `sessionId` to the turn-active clear, which — after the unchanged resolver-scope clear — tag-scans `_turnSessionIdByScope` and clears every bucket that session lit (Plan A). Hooks (UserPromptSubmit and Stop) now forward their PTY `CCVIEWER_INSTANCE_KEY`, and the scope resolver accepts it only after validating it against a live record with a matching normalized cwd — so a first turn on a same-cwd twin resolves instance-level instead of collapsing to the shared project-level bucket (Plan C). The workspace close-reaper now also reaps the killed instance's own bucket, guarded so a BOUND twin close never wipes the survivor's shared `''` bucket. The web interrupt (Stop button / queue-suppress) carries the live turn's sessionId (and clears it on every view/workspace reset; a reconnect/refresh re-learns it from the heartbeat), so the tag-scan reaches the instance-keyed START bucket a project-level view scope would miss, and the cleared scope still emits its `agent_loop_end`. The bound same-cwd twin still folds to the shared `''` bucket (the deferred case②), unchanged. Known residual: a silently-killed process (no Stop hook, not explicitly closed) can still leave a bucket `active` until its next completed turn or an explicit close.
- 24cba9d: Workspace tab status dot: the always-blue dot on the multi-workspace tab bar now carries three mutually-exclusive states — a spinning arc ring while the workspace has an unfinished request in flight (running takes priority), a primary-blue solid dot for the currently-viewed tab, and a grey solid dot for hidden/inactive tabs. `GET /api/live-processes` gains a per-row `busy` boolean computed from the interceptor's per-scope turn/streaming buckets (read-only probe, never instantiates a bucket — the GET stays side-effect free) plus the SDK manager's live turn gate (a non-null gate answer is authoritative for SDK rows, so an idle sibling never cross-lights from the shared bound bucket); the probe covers both producer key shapes (project-only buckets from ambiguous same-cwd hook scopes and instance-keyed `project\0instance` buckets). The frontend piggybacks the existing 5s poll (a turn shorter than the interval may be missed, and busy can linger up to one poll interval after a turn ends), so no new subscription channel is opened and no conversation content is touched — only the abstract running state. The busy ring keeps the same 8px slot (no tab-name jitter), honors prefers-reduced-motion, and exposes the "Working…" state via tooltip + `role="img"`/`aria-label` (all 18 locales).
  
  Known limitation (pre-existing server scope model, deliberately NOT changed here): the bound project collapses to the shared `''` scope bucket by NAME, so two same-basename workspaces (or same-cwd twins of the bound project) share one bucket — a turn in either one lights both tabs' rings; and a stuck bucket from a silently-killed process (no Stop hook) or from a same-cwd twin's first turn (a project-level bucket the instance-scoped Stop clears a different key for) can leave a bucket `active` indefinitely — the instance-keyed variant only clears on a full workspace stop / `resetScopeRuntime`, not necessarily on the workspace's next completed turn. Fixing the turn-scope lifecycle (migrating/clearing the bound bucket on `initForWorkspace` rebind, and keying the stop clear by the start-time scope) is a separate server-core change tracked for a later fix.

## 1.9.47

### Patch Changes

- d9f53d3: Open HTML files referenced in the chat transcript in the sandboxed HTML preview (as the file browser does) instead of the generic text viewer, on both desktop and mobile.
- d475681: Log-management "Preview" cells now render recognized user-uploaded image references (quoted/bare `/tmp/cc-viewer-uploads/…` paths and `[Image: source: …]` placeholders) as a bare inline SVG icon glyph — currentColor, following the skin's text color, no "[Image]" text — instead of the raw path. Rows whose prompt embeds an image — including single-prompt rows — open a hover popover that renders the image as a click-to-zoom thumbnail alongside the prompt text; a missing file degrades to the same bare icon glyph. The same thumbnail rendering applies in the User Prompts modal's Original and Context modes (Text mode stays plain). The User Prompt Nav previously stripped image markers entirely (hiding that a prompt carried an image); refs are now kept as a sentinel and rendered as the bare SVG icon glyph in the nav list, following the skin/hover color. The chat image component moved to a shared common module.
- 3467a72: Persist the chat-composer busy queue to disk so queued-but-unsent prompts survive a server restart. The queue stays server-authoritative; a plain browser refresh already replays it, so the only gap was a Node process restart wiping the in-memory queue (PTY `chat-queue` and SDK `sdk-manager` modes). Restart survivors are restored as parked "recovered" bubbles — visible but never auto-drained into a possibly-wrong brand-new conversation (a PTY `instanceKey` is random per spawn and always dead after a restart); the user explicitly sends one now (re-anchored to the current view) or removes it. A deliberate stop of the server process (or closing an SDK workspace) deletes the persisted file, while a self-restart/update keeps it via a restart-intent marker; a session/workspace switch keeps restored items parked (the client's automatic post-reconnect reload also fires a queue-clear it cannot tell from a real switch, so switch never discards restart survivors). Items are validated, re-sanitized, length-capped at enqueue, and evicted past a 50-item cap / 24h TTL; the on-disk mirror uses the shared atomic JSON store with per-owner files so concurrent cc-viewer processes never clobber each other, and restored items carry a restart-stable cwd so a same-basename workspace never receives another's prompt.
- 9a2cc21: Move the scheduled-tasks countdown entry from the left nav rail into the composer toolbar, between the user prompt navigation button and the clear-context button, and switch its glyph from a clock outline to an alarm-clock icon. In the desktop `--terminal` layout with the PTY panel shown (where the composer is not rendered), the terminal toolbar hosts the same entry between UltraPlan and clear-context, with the nav rail kept as a fallback. The button keeps its existing hover/click popover of pending tasks with live countdowns and the modal integration; desktop only.
- 5014566: Shorten the active-agents card title to "活跃 SubAgent" / "Active SubAgents" (drop the "/ Teammate" suffix) and render the count as `(N)` instead of "N 个代理".
- 44178f2: Add a side-by-side (split) mode to the git full-file diff view, with a Unified/Split toolbar toggle, GitHub-style inline word highlighting on changed lines, a center divider between the panes, and the choice persisted as a personal preference — defaulting to split under `ccv --sdk` when no preference has been saved. Long runs of unchanged lines are collapsed by default (keeping 3 lines of context) into one-way expandable gap bars in both unified and split modes. Desktop-only split; mobile stays unified.
- 52f4723: Log-manager "概览" (overview) prompt extraction now strips paired harness-chrome tag blocks (system-reminder, command wrappers, teammate/task notifications, compaction summaries, deferred-tool listings, etc.) and keeps the text outside them — a user prompt followed by a trailing `<system-reminder>…</system-reminder>` no longer leaks the tag into the 100-char preview truncation. User-authored markup (e.g. `<div>x</div>`) is preserved. Shared new `@ccv/core/system-tags` primitives (`stripPairedTags` / `stripHarnessTags` / `stripLeadingHarnessTags`); the frontend classifier, the server preview extractor, and both leading-tag strippers converge on them. Known limitation: prompts.jsonl rows already truncated mid-tag by the 100-char cap cannot be repaired (pairing info lost); only rows whose full tag survived the cap are cleaned, and newly-written rows are stripped before truncation.

## 1.9.46

### Patch Changes

- b21c674: - fix(server+web): stamp per-message timestamps onto the cold-window checkpoint so folded user prompts anchor correctly. A cold window starts on a checkpoint carrying the whole folded prefix with no per-message `_timestamp`, so the client stamped every folded message with the checkpoint's own ts — collapsing the whole folded region to one value (the first user prompt's), and the prompt nav anchored every folded click to the first prompt. The server replays the entries before the window and attaches a positional `_tsSeed`/`_generatedTsSeed` onto the window's first mainAgent checkpoint, gated by `stampCheckpointTs` only on chat cold-load (`/events`) — export/upload paths stay byte-identical. All three data wires are covered: v1 legacy splices the seed into the raw line; v2 wire stamps the promoted (or organic) window-start checkpoint object directly; and the default-on v3 wire replays the leader journal into the same positional timeline, stamps the window's first mainAgent row, and lets the client v3 assembler carry it onto the assembled entry. The client pours the seed into its positional accumulators, keeps a backfill-only guard that never overwrites an existing message ts, aligns the session stable id to the seed start, and drops stale pre-fix mobile caches (entryCache protocol v2). The seed stays exactly aligned with the client's own timeline: teammate/sub entries never contribute, /clear resets per the writer's boundary marker, /compact truncates without resetting, replace-tail never resets, and whenever a main entry's position count cannot be determined (missing count / unparseable / crash-orphan) the whole seed is withheld rather than risk a wrong one. Coverage: `checkpoint-ts.test.js`, `log-stream-checkpoint-ts.test.js`, `v2-checkpoint-ts-seed.test.js`, `v2-meta-rows-seed.test.js`, `v2-boundary-seed.test.js`, `v3-assembler-seed.test.js`, `checkpoint-ts-replay-parity.test.js`.
- 9a3f790: - feat(server+web): deep-link to a specific session via the URL hash. The address bar now tracks the viewed session as `#/<sessionId>` (written on every session switch via replaceState, no navigation), and opening such a link anchors the view to that conversation — a `#/<projectName>` token resolves to the project's newest main-bearing session (meta.startTs DESC). A brand-new session that has not minted its sessionId yet gets a `#/tmp-<rand>` placeholder bridged to the real id through a localStorage map once its first turn lands. Anchoring is read-only (no resume injection, no steering of typed input, no dead-project auto-detach) and **follows the newest session**: the anchor auto-releases back to follow-latest once the anchored session is no longer the latest (e.g. a `/clear` or a new terminal). New read-only route `GET /api/resolve-session` (`?sid=` finds the owning project across all projects; `?project=` resolves to the latest session), same-origin gated. The anchor is written up front and decoupled from the pin: warm channel switches and cold cache-hit paints derive the session from the committed `mainAgentSessions` slice synchronously (before a restore can block it), a pure cold load writes at commit time, and a post-commit fallback keyed only to the rendered view's target session covers boot, live new-session boundaries, detach / boundary release, workspace resets and pin-hydrate adoption — so warm switches, boot, and live new sessions all re-anchor even when the pin did not change. A view with no session clears the anchor (an attached anchor survives an empty commit); the `tmp-<rand>` placeholder is keyed to the session's stable id so a placeholder minted for one session can never be re-targeted at another. Coverage: `resolve-session.test.js`, `deep-link.test.js`, `deep-link-hash-sync.test.js`, `session-manager.test.js`.
- 0088b0b: - feat(web): fold early history in large conversations + one-shot expand + full user-prompt nav. On first entry into a conversation with more than 1000 items, only the newest 1000 stay mounted and the older ones fold behind a "View more conversation" button at the top; clicking expands them all in one go (rAF-chunked on desktop/iOS to avoid a long-task DOM mount, direct on Android's Virtuoso), and once expanded they never re-fold. The fold anchor is pinned at init, so subsequent live streaming appends do not consume the 1000-item budget or push the top out of view. The user-prompt nav now covers the whole current session (including the folded region) instead of only the rendered window — clicking a folded prompt expands first, then anchors to it; the mobile prompt list is clickable to anchor too. Also fixes: the "load earlier" expansion was reset on every streaming tick, and a shard prepend's window expansion was wiped in the same commit. Coverage: `chat-load-more-window-guard.test.js`, `promptFullIndex.test.js`.
- bd862a7: - docs + tests: replace the internal example host (carrying a company-identifying name) and its `/...` path prefix with neutral `sandbox-office.example.com` / `/proxy/...` placeholders, removing the identifying marker from the CCV_BASE_URL docs, code comments, and test fixtures
- af58587: - refactor(server+web): converge session-identity terminology — internal renames only, no behavior or wire/disk format change. Server: `listSessionIds` → `listSessionDirNames` (it returns directory names), `parseV2Ref().sessionId` → `.dirName`, and directory-name locals (`sid` → `dirName`) across session-list/stats-worker/log-zip/convert/verify/resume-list, so the on-disk dir name is never confused with the wire session UUID. Client: the timestamp-based pin identity is renamed off the wire-sessionId namespace — `vm.currentSessionId` → `currentStableId`, `entry._sessionId` → `_stableId`, `pinnedSessionTs` → `pinnedStableId` — making the two identity spaces (wire UUID vs ts stableId) explicit. Wire/API/disk fields (`meta.sessionId`, `?sid`, SSE `sessionId`, `shard.sid`, `pinnedSessionId`, `sessionUuid`, `v2:<project>/<dirToken>`) are unchanged. Coverage: `v2-convert.test.js`, `v2-adapter.test.js`, `session-manager.test.js`, `response-thinking.test.js`.
- af58587: - fix(server+web): workspace switching no longer pours the launched workspace's full history into tabs viewing a different project / instance / attached session. The launch `load_start`/`load_chunk`/`load_end` broadcast is now scoped to project-level viewers of the launched project only (stamped with the target or unstamped; foreign projects, instance-stamped sibling views, and sid-attached session views are excluded), snapshotted as a copy right after the `workspace_started` fan-out and before the first source-scan await; a same-cwd forceNew (SDK "+1" and PTY "New Session" alike) is classified as a sibling launch and replays nothing; `load_start`/`load_end` carry the `project` identity. The client identity-checks load frames before touching any vm state (identity-less frames = per-connection cold loads / old servers, still accepted), including the tap channels' shard cursor; `workspace_started` resets only affected views (the bound view and a project-level view of the launched project) while foreign project / instance / sid views keep their content, and a bound view whose connection stamp died with the rebind re-scopes cold itself (the close-rebind contract). The `_hydratePin` gate now hydrates only on the bound view, so a foreign view can no longer persist a foreign session id into the new bound project's pin file. Coverage: `api-workspaces-launch-scope.test.js`, `view-router.test.js`, `sse-attach-buffer.test.js`, `workspace-launch-crosstalk.test.js`, `live-processes-refresh.test.js`.
- bd862a7: - docs: rename `docs/workspace-create.md` (+`.zh.md`) to `docs/workspaces.md` (+`.zh.md`) since it is no longer limited to create, and add the missing `POST /api/workspaces/stop` section (close-all vs targeted `{project, instanceKey}` close, request/response fields, `killedActive`/`rebound` semantics, 409 ambiguous + `candidates`, 404, 400); README language entries and history links point at the new name

## 1.9.45

### Patch Changes

- - test(server): point workspaceClaudePath at process.execPath in spawn-once create tests

## 1.9.44

### Patch Changes

- ec103db: - Global Settings gains a machine-global "Workspace launch directory" override (`workspacesRoot` pref) for `POST /api/workspaces/create`; precedence is `CCV_WORKSPACES_ROOT` env > pref > default, the override must already exist and passes the same safety validation, and it is admin-gated.
  - `POST /api/workspaces/stop` now accepts an optional `{ project, instanceKey }` body to close a single workspace (targeted close, reusing the live-process close + rebound logic) instead of always closing every workspace; an empty body keeps the close-all behavior. The route is now admin + same-origin gated.

## 1.9.43

### Patch Changes

- f55d67f: feat(cli): add `--cwd <dir>` launch option. ccv now starts inside the given directory — `~/` is expanded (bare `~` included), and missing directories are created recursively before launch (equivalent to `mkdir -p <dir> && cd <dir> && ccv`; other relative-path flags such as `--user-avatar` then resolve against the target, matching the cd-first model). The switch happens before anything captures `process.cwd()`, so the viewer project binding, PTY/SDK spawn cwd, workspace registration, and updater restart all point at the target directory. Flag scanning stops at the first literal `--`, so `ccv run -- <tool> --cwd …` keeps the wrapped tool's own flag. Existing directory permissions are never modified; an existing non-directory path or a filesystem root is rejected with a clear error. Documented in `cli.help` (zh/en/zh-TW; other locales fall back to English) and README.
  
  Coverage: `cli-cwd.test.js`.
- 9f722c1: feat(server): add `GET /api/external/assistant-stream` — a standalone SSE endpoint for third-party consumers to subscribe to mainAgent assistant **text** of one session (`?session=<uuid>`) or one project (`?project=<name>`). It replays the target's existing text first (including frozen `parts/<N>/` shards), then follows live; each completed assistant response yields one `event: text` frame with payload `{"text":"..."}`, plus `ready` / `ping` / `error` control frames. Only `type:"text"` blocks are surfaced (thinking/tool_use/tool_result dropped); teammate and subagent turns are excluded by the `kind==='main' && !meta.leader` gate. The endpoint is deliberately independent of `/events` and `deps.clients`: history is read straight from disk (`assistant-history`), live turns are observed through a new optional per-item listener on the shared `V2LiveFeed` (zero overhead when unused, listener errors isolated). Auth reuses the global decideAuth, and cross-origin browser requests must present a valid token. Bounded queues, backpressure, and a workspace-switch self-heal guard the connection. Documented in `docs/assistant-stream.md` (+ `.zh.md`).
  
  fix(server): shard rotation now hands the live feed the ACTIVE session dir, not the frozen `parts/<N>` shard — previously each rotation replayed the whole frozen shard as "live" and the real session dir was never re-attached without suppression (its first post-cut turns could be swallowed). `reattachAfterShardRotation` also defensively rejects shard paths.
  
  Coverage: `v2-assistant-text.test.js`, `v2-live-feed-item-listeners.test.js`, `external-assistant-stream.test.js`, `external-assistant-stream-e2e.test.js`.
- e4b0fa7: fix(server): close the sensitive-dir registration bypass on the legacy workspace routes, and
  harden the assistant-stream SSE lifecycle.
  
  - `POST /api/workspaces/launch` and `POST /api/workspaces/add` now refuse to register a
    sensitive directory (`~`, `~/.ssh`, a symlink to `/`, an ancestor of a protected path, …) —
    the same guard the new `/api/workspaces/create` already applied. A registered workspace
    becomes a file-API allowlist root whose project exemption would otherwise expose secrets the
    denylist blocks; the new `prepareExistingWorkspaceDir()` in `lib/workspace-create.js` is the
    shared base-independent check. Rejections surface as `403 sensitive_rejected`/`root_rejected`.
  - `GET /api/external/assistant-stream`: the history replay loop now has a total byte budget
    (`HISTORY_REPLAY_MAX_BYTES`, 64 MB) — over budget it stops and tells the caller to narrow to
    `?session=`, so a stalled client can no longer hold a connection + disk-read loop open
    indefinitely. The feed listener detach is made defensive (a `null`-safe `unsub` plus an
    immediate post-attach re-check) so a future `await` in the synchronous attach window cannot
    leak a listener onto the shared feed.
  - `workspace-registry`: `MAX_WORKSPACES` gains a `_setMaxWorkspacesForTests()` seam (the comment
    previously claimed test-overridability that did not exist).
  - Docs: `docs/remote-prompt.md` (+`.zh.md`) — clarify the auth-prelude error shapes
    (`host-not-allowed` keeps `ok:false`+`host`) and document that a transient PTY write failure
    drops the prompt (strict-anchor, no in-queue retry). Translated READMEs: align the
    assistant-stream / create-workspace advanced-link lines to the section's plain-paragraph
    style (drop the stray `* ` list markers).
  
  Coverage: packages/app/test/workspace-create-lib.test.js, packages/app/test/api-workspace-create.test.js,
  packages/app/test/external-assistant-stream.test.js.
- 3ae4b9e: feat(server): add `POST /api/remote-prompt` for external prompt injection. An external caller can write a prompt into a session this process manages, targeted by `project` / `sessionId` / `instanceKey`. `mode:"btw"` (default) queues the prompt for the next turn boundary; `mode:"force"` interrupts the running turn and injects immediately (best-effort). Reuses the existing admin + same-origin guard (loopback is admin; headerless CLI/curl pass; cross-site browsers 403). PTY uses chat-queue enqueue / enqueue+sendNow with rollback; SDK uses sendUserMessage / forceSendUserMessage with a queue-depth precheck and approval-close broadcast. Detached IM/Pi workers are out of scope. Documented in `docs/remote-prompt.md` (+ `.zh.md`).
  
  Coverage: `remote-prompt.test.js`, `api-remote-prompt.test.js`, `api-remote-prompt-sdk.test.js`, `api-remote-prompt-http.test.js`.
- d9794e7: feat(server): add POST /api/workspaces/create to create + open a workspace via HTTP(S) — the
  HTTP mirror of `ccv --cwd <dir>`. Given `{ projectName }`, the endpoint creates the folder
  under the workspace base, registers it, and spawns a claude/SDK child with that folder as its
  cwd (create+open: binds the project and broadcasts `workspace_started`, exactly like
  `POST /api/workspaces/launch` on an existing dir).
  
  - The base is a dedicated `CCV_WORKSPACES_ROOT` (default `~/cc-viewer-workspaces`), snapshotted
    and validated at first use — never the drifting `CCV_PROJECT_DIR`, never `LOG_DIR` or the
    home dir. The base must not be a filesystem root or overlap a sensitive path / log dir.
  - `projectName` is a strict single-segment name (no path, separators, traversal, leading `.`,
    `~`, or Windows reserved names), and the canonicalized target must stay inside the base and
    must not touch a sensitive prefix (`~/.ssh`, `~/Library/Keychains`, `/etc`, …) inside OR as
    an ancestor — otherwise a registered workspace would exempt secrets from the file-API
    denylist. This hardens ONLY the new route; the same bypass is pre-existing in
    `/api/workspaces/launch` and `/api/workspaces/add` and is out of scope here.
  - Idempotent: a repeated create reuses/attaches instead of spawning a duplicate; `forceNew`
    opts into the sibling semantics of `/api/workspaces/launch`. `registerWorkspace` now caps at
    50 workspaces (409 `workspace_limit`).
  - Shared bind/spawn/broadcast extracted to `routes/workspace-launch.js` so `/api/workspaces/launch`
    and `/api/workspaces/create` drive the same path; the registry cap and the new route are
    covered by machine error codes, and `server/i18n.js` is unchanged (HTTP route contract).
  - Docs: `docs/workspace-create.md` + `docs/workspace-create.zh.md`, README (+17 translations),
    history.md.
  
  Coverage: packages/app/test/workspace-create-lib.test.js, packages/app/test/api-workspace-create.test.js,
  packages/app/test/api-workspace-create-http.test.js.

## 1.9.42

### Patch Changes

- db86941: feat(web+server): warn in IM settings when the effective proxy profile is the official Claude login
  
  The IM worker runs on Pi and cannot use the official Claude login (OAuth/Default). The IM platform settings panel now shows an always-on warning (from the server's pre-flight verdict on GET /api/im/:platform/status) when the effective proxy profile is Default / missing / has no baseURL, guiding the user to pick a custom proxy profile under "Advanced settings → Select model".
- db86941: fix(server): move the IM start state out of preferences into in-memory runtime state
  
  The IM platform `enabled` flag is no longer persisted in preferences.json. Starting/stopping an IM is now a runtime decision that follows the main ccv process (an in-memory map in im-process-manager), so a second terminal launching ccv can no longer respawn an IM you stopped elsewhere.
  
  - Startup no longer auto-spawns IM workers from a stored `enabled` flag: `reconcileImProcesses` is now adopt-only — it adopts already-alive detached workers into the runtime state (so status stays truthful across a main restart) but never spawns.
  - The status route synthesizes `enabled` from the runtime/liveness state, so the settings toggle, header chip, and tab bar keep working unchanged.
  - The worker's bridge no longer gates on `cfg.enabled` — being spawned IS the start signal.
  - Other config fields (credentials, allowlist, proxy profile, usage footer, etc.) are unaffected and stay in preferences.
  
  Coverage: im-process-manager.test.js, im-routes-gap.test.js, api-im.test.js, branch-lib-im-process-manager.test.js, {dingtalk,feishu,wecom,discord}-config.test.js, dingtalk-bridge.test.js, branch-lib-im-bridge-core.test.js.
- db86941: feat(server): switch IM worker harness from Claude Code to Pi
  
  Replace the IM (DingTalk/Feishu/WeCom/Discord) worker harness with the in-process Pi SDK (`@earendil-works/pi-coding-agent@1.7.0`, exact-pinned).
  
  - The `--im-pty` form is removed; `--im` / `--im-sdk` now boot a Pi session (PTY worker, interceptor live-text side-channel, sdk-manager IM branches, and `im-permissions` are deleted).
  - The bridge keeps the same `sendPrompt / interrupt / isSessionAvailable / isStreaming / getReplyText` deps contract; turn boundaries now come from Pi's `agent_settled` event and streaming text from `text_delta`, replacing the heuristic idle-poll and SSE side-channel.
  - A fail-closed Pi guard maps lowercase Pi tool names onto the existing `evaluateImDeny` rules (unknown tools default-deny; `codemode`/`tool_search`/`powershell`/dangerous MCP patterns blocked) and the worker refuses to boot if the guard fails to load.
  - Credential process isolation: models.json carries only a non-secret placeholder key; the real key is injected by the worker's in-process loopback proxy (decrypted from the credential vault) on the outbound hop — the plaintext key is never written to disk in the agent-accessible tree nor placed in the agent process. The IM worker requires a non-Default custom proxy profile (the official Claude login / OAuth is not supported).
  
  Requires Node >= 22.19.
  
  Coverage: `pi-guard.test.js`, `pi-harness.test.js`, `pi-models.test.js`, `pi-loopback-e2e.test.js`, `interceptor-loopback-bypass.test.js`, `im-bridge-core.test.js`, `im-bridge-core-deep.test.js`, `branch-lib-im-bridge-core.test.js`, `dingtalk-bridge.test.js`, `feishu-bridge.test.js`, `wecom-bridge.test.js`, `discord-bridge.test.js`, `cli-modes.test.js`, `branch-cli.test.js`, `compact-inject-wiring.test.js`, `pty-manager-gap.test.js`, `sdk-manager-query.test.js`, `sdk-unattended.test.js`.
- db86941: feat(server): Pi IM workers — three Phase-2 capabilities (usage footer, IM-aware compaction, MCP allowlist)
  
  - Opt-in per-platform "usage & cost footer" (default off): each IM reply ends with `· 12.3k in / 1.2k out · $0.043` (cost shown only when the model has pricing). Appended at the single turn-end choke point, it reaches all four platforms across every reply path (streaming AI card, multi-chunk card, plain text). The per-turn numbers are the diff of session-cumulative usage snapshotted at turn start.
  - IM-aware compaction template: a `session_before_compact` extension summarizes auto-compaction preserving the `⟦im:id:sender⟧` sender markers, user instructions, and pending items; any failure/truncation/abort falls back to Pi's default summarizer. The harness now calls `session.bindExtensions()` (required for extensions to activate).
  - Operator-managed MCP allowlist at `LOG_DIR/im-mcp.json` (stdio + streamable HTTP): sanitized server configs (no `!`-prefixed shell values, https-only except loopback, allowlisted commands), vault-injected secrets resolved in memory, `direct` exposure with codemode disabled. The allowlist file is write-protected by the IM deny layer; MCP tools are gated by a per-server tool allowlist plus path checks, and the MCP resource tools are explicitly denied.
  
  Coverage: pi-harness.test.js, pi-compact.test.js, pi-mcp.test.js, pi-guard.test.js, im-deny.test.js, im-bridge-core.test.js, im-bridge-core-deep.test.js, {dingtalk,feishu,wecom,discord}-config.test.js, apps/web/test/im-usage-footer-i18n.test.js.
- 65d3e71: fix(server): harden the IM deny layer, worker env, and Pi live-text
  
  Phase-3 cleanup of the Pi IM harness — deny-layer gaps, worker env isolation, and live-text shaping.
  
  - **Deny layer (F4–F8)**: vault-injected MCP secret values are validated before injection (a leading `!` or `$`-ref that Pi would re-interpret is rejected, dropping the server; the same check now also covers resolved stdio `env` values); im-mcp.json credentials are no longer accepted as literals (stdio `env` must be `$VAR` refs, HTTP headers must come from `secrets`) and the file is now read-denied too; the IM compaction template neutralizes spoofable `⟦…⟧` sender markers and fence tags in untrusted content (genuine markers become inert `[im:…]` text — sender ids survive as text, but markers no longer carry spoofable authority); Bash access to im-mcp.json / the credential vault / the IM secret+task files gains a path-aware check — each command token is matched against the protected basenames via a real glob translation, so wildcarded-extension (`*.key`, `*.j??n`), bracket (`[m]aster.key`), leading-wildcard (`*mcp*`, `*.json`), quote-concatenation, `$var` / chained-`$var` indirection, `--include=<glob>` flag values, and `find -name` forms are all caught, while broad globs that cannot match (`im-mcp-backup*`, `*.md`, `ls *`) stay allowed; and writes through a symlinked parent or a dangling symlink (single-hop, including a relative symlink target) into a denied dir now resolve the deepest existing ancestor so they are denied. (Multi-hop dangling chains remain fail-open — a documented speedbump limit.)
  - **Worker env (A)**: `buildChildEnv` is now an allowlist — it no longer inherits provider keys (`ANTHROPIC_*`/`OPENAI_*`/…), `PI_*`, proxy vars, or internal `CCV_*`; only OS basics, locale, and a re-added `CCV_LOG_DIR` / `CLAUDE_CONFIG_DIR` survive. (Real auth already flows vault→loopback-proxy→placeholder models.json.) Note: stripping proxy/CA vars means the worker's egress does not traverse a corporate proxy — see the trade-off note in history. Side effect: because the worker env is allowlisted, stdio MCP servers can no longer resolve `$VAR` credential refs — stdio credentials are effectively unsupported this release (HTTP `secrets` still works).
  - **Pi live-text (B)**: tool-call-only assistant messages no longer leave blank lines — the `\n\n` separator is added lazily on the next message's first text delta. (Retry de-dup is a documented known limitation: Pi's failure/overflow retry signals have no reliable event point to truncate the failed fragment, so a retried attempt's partial text can briefly appear in the live card; the authoritative final text is unaffected.)
  
  Coverage: im-deny.test.js, pi-guard.test.js, pi-mcp.test.js, pi-compact.test.js, im-process-manager.test.js, pi-harness.test.js.

## 1.9.41

### Patch Changes

- 08874e8: feat(web+server): Agent-Loop analysis timeline
  
  - New left-sidebar entry opens a fullscreen DevTools-style timeline of the current session: the main agent on top split into "thinking" and "tool call" lanes, then one lane per sub-agent/teammate with enter/exit marked. Entry lives at the network-mode request-list title or the local-log nav sidebar (hidden in regular chat); the modal is lazy-rendered only when opened and closes only via ESC or (x), not the backdrop.
  - A top overview minimap zooms/pans the main timeline; clicking a segment shows its details (tool input/result, thinking text); turn breadcrumbs zoom to a turn; double-click zooms to a segment; an idle-gap "compress" toggle (on by default) collapses idle spans into fixed-width bands; a "Follow" pill pins the view to the latest activity in a live session.
  - Each sub-agent lane stacks its own thinking track on top and its tool track below, and every sub-agent/teammate gets its own lane keyed by spawn — teammates merge into their spawn lane via the prompt prefix, orphan rows (spawn outside the loaded window) key by session+conv/name, and internal `sub-fp-*` helpers render no phantom lane. Lanes with no work in the selected interval are hidden.
  - Tool spans carry an `endSource` tag (transcript / carrier-upper-bound / slice / running) with no fabricated end; a new read-only `GET /api/agent-loop-timings` endpoint reads true per-tool start/end times from the Claude Code transcript (main + `subagents/agent-*.jsonl`) and the modal merges them as overrides, falling back to estimated timing otherwise.
  - Imported-history (`?logfile=`) sessions derive lanes from assistant `body.messages` blocks when an entry has no `response.body.content`, so they no longer render an empty timeline. Opening the modal auto-loads the full conversation history (the cold load reconnects with `limit=0`, reconnecting back to the windowed limit when the modal closes).
  
  Coverage: `agent-loop-model.test.js`, `agent-loop-timings.test.js`, `agent-loop-i18n.test.js`.
- 08874e8: feat(web+server): lower context-compaction watermarks (reminder 70%, forced 900K)
  
  - The built-in default compaction rule now reminds at 70% of the context window (was 75%).
  - The hard-coded streaming forced-compaction threshold now interrupts and injects the default script at 900K tokens (was 960K).
  
  Coverage: `context-compaction.test.js`, `context-compaction-wiring.test.js`, `compact-inject-wiring.test.js`.

## 1.9.40

### Patch Changes

- 2ee98b5: feat(web): active agent card rows show identity avatars instead of a status dot
  
  Each row of the SDK active SubAgent/Teammate card now shows a circular identity avatar in place of the blinking status dot. The card is SDK-gated, so every row — subagent or teammate — uses the teammate portrait pipeline (name-hash background + role SVG); the sub-agent glyph fallback is kept only as defensive dead code (unreachable today). Row avatars never pulse (the header liveDot carries the liveness affordance), pending avatars are dimmed, and the avatar hash input is the teammate's name or the stable task key — never the mutable display title or the localized label — so colors neither flip mid-task nor depend on the UI language.
- 2ee98b5: fix(web): hide session-level "Context Usage" and "MCP Status" tabs when the selected entry is not the main agent
  
  In the network/报文 (raw) detail view, the "上下文用量" and "MCP 状态" tabs are session-level content (the whole SDK session), not per-request content. They are now gated on `sdkMode && isMainAgent(request)`, so a SubAgent/Teammate selection no longer shows tabs that do not belong to it; main-agent selections are unchanged. The tab strip's active-key fallback already lands on "Context" when the active tab is hidden.
- 2ee98b5: feat(web+server): per-platform "Select model" (proxy hot-switch) for messaging integrations
  
  Each IM platform (DingTalk / Feishu / WeCom / Discord) gains a "Select model" selector in its advanced settings that pins the platform to the large model behind a chosen proxy hot-switch profile (upstream URL / model / API key). Leaving it empty follows the global default; options come from the shared `/api/proxy-profiles` list. The choice is persisted to that platform's `preferences.json.<platform>.proxyProfileId`; on worker boot — before importing proxy/interceptor — the pin is written to `IM_<id>/active-profile.json`, taking effect on the next worker restart. Both the SDK and the legacy PTY workers apply the pin. Changing it while the worker runs shows a "restart to apply" hint; a deleted pinned profile falls back to Default at runtime and is flagged "Deleted" in the UI. Upgrade-safe: when the config pin is empty but the workspace already has a runtime-set pin (e.g. set via the worker's own proxy UI), the first boot adopts it into the config rather than discarding it, after which the config is authoritative; full config saves from older clients that omit the field keep the stored pin. A `process.chdir(IM_<id>)` at worker startup keeps the workspace binding correct when the worker is hand-started from another directory.
- 2ee98b5: feat(web): SDK-mode chat bubbles give subagents the teammate portrait, matching the active-agents card
  
  In `--sdk` mode a sub-agent chat row now renders the same teammate portrait (role SVG + hash color) as the floating active-agents card instead of the classic sub glyph. Both sides hash the very same identity — the spawn block's `sa:<toolUseId>` (the immutable Agent/Task `tool_use` id), not the volatile task id — so the bubble and the card stay identical and the bubble never depends on the task store: the portrait is derived purely from the transcript and persists after the task completes or the store batch-resets. Teammate rows are unchanged, and SDK sub-agent rows join the avatar animation post-pass (only the newest animates, the rest stay static). Merged tool-runs no longer cross sub-agent task boundaries, so a merged bubble never shows one agent's portrait over another's content. Non-sdk rows keep the glyph fallback. Known limitation: when one turn spawns several subagents in parallel (multiple Agent blocks in one response), they resolve to that turn's first spawn block and share one portrait.
- 2ee98b5: fix(web): align SDK sub-agent chat avatar with the card and add task-description labels
  
  The SDK sub-agent chat bubble resolved its avatar key by a positional backward-scan of the transcript, which fails on real transcripts (interleaved tool_use rows) and left bubbles showing the generic glyph while the floating card showed the correct portrait. The bubble now resolves its spawn identity via the row's conv channel (`sub-<suffix>`, byte-exact vs the spawn block id) or its own prompt prefix — the same robust join the card uses — so bubble and card hash the identical `sa:<toolUseId>` portrait across every turn, parallel siblings, and background spawns. Sub-agent bubble labels now show the task description (`SubAgent: <description>`, all modes) instead of the bare subtype when a description is resolvable, matching the card's title.
- 2ee98b5: fix(web): compaction watermark line shows only in the last 10% of the window before the threshold
  
  The dashed line on the context usage bar used a fixed 100K-token proximity window, so on a 1M-token window (Opus 4.5) it already appeared at 22% usage. The proximity is now 10% of the window cap: the line stays hidden until usage enters the final stretch below the compaction threshold (e.g. 65% for a 75% rule on any window size). When the window cap is unavailable, the threshold itself is the proximity base.

## 1.9.39

### Patch Changes

- 52eb7a1: feat(web+server): archive-box icon for the compaction menu entry, and compaction rules become a per-project preference
  
  - The "Context compaction" menu row icon changes from the inward-converging "shrink" arrows to an archive/box glyph so users understand the feature packs the context into a compressed bundle.
  - Compaction rules change from machine-global to a normal user preference (themeColor parity) that a project fork can override. Backward/forward compatible: prefs without the key still hydrate the built-in default rule, and a fork without its own copy inherits the global list.
  
  Coverage: `api-preferences.test.js`, `project-prefs.test.js`, `context-compaction-wiring.test.js`.

## 1.9.38

### Patch Changes

- c000823: feat(web): context compaction prompts on the first fresh above-threshold reading
  
  The compaction reminder (confirm bubble, countdown, or automatic injection, depending on the rule's execution timing) now fires at the first turn-end check whose fresh usage reading exceeds a rule's threshold; the previous two-consecutive-readings debounce is removed. Freshness fingerprinting, hysteresis, post-injection cooldown, decline deferral, permanent ignore, and the failure circuit breaker are unchanged, as is the 960K forced compaction. The settings-modal hint (all 18 locales) and both READMEs are updated to match.
  
  feat(web): compaction busy hint shown inline next to the confirm button
  
  When the "Compact now" button is disabled because a turn is in flight, the reason ("Compaction is possible only after the current turn ends") now renders inline next to the button in the warning color instead of as a hover-only tooltip, so the affordance does not depend on the user hovering long enough to discover it.
  
  feat(web): compaction bubble body explains why compaction matters
  
  The bubble body no longer just states "rule triggered"; it now reads "rule triggered — context keeps growing, compacting now preserves response quality" in all 18 locales, so the user sees the reason to compact rather than a bare threshold hit.
  
  Coverage: `context-compaction-i18n.test.js`.
- 9be2579: feat(web+server): context compaction settings — configurable /compact rules with threshold-based confirm
  
  Quick-settings menu gains a "Context compaction" entry managing a list of compaction rules (title / custom script / percent-or-K threshold), stored as the global `contextCompaction` key in preferences.json. After a turn ends, context usage is read from the SDK snapshot (get_context_usage) or the PTY context_window event; the first fresh over-threshold reading surfaces a reminder, and `/compact <script>` is injected through an idle-guarded server path (SDK sendUserMessage turn-gate / PTY chatQueue.injectCommand with strict anchor routing). Includes hysteresis, cooldown, a failure circuit-breaker, cross-tab dedupe, and a management modal sharing the quick-shortcuts list UI.
  
  Each rule also carries an "execution timing": ask-the-user, auto-after-30s, auto-after-3min (a countdown bubble that can be acted on or declined early, paused while hidden), or fully automatic (inject without a bubble). The reminder now floats as a bubble above the composer aligned to the quick-settings star instead of a full-width bar, with an explicit (x) "decline this time, remind me later" (re-reminds after the next turn ends or context grows +50K tokens / +5%).
  
  A built-in "default compaction rule" (75% / ask-the-user) is now always present — it cannot be deleted (whitelisted `builtinId`, merged into every config so existing users who cleared their list get it back), but its title / script / threshold / enabled / timing are all user-editable. A watermark line marks the lowest enabled rule's threshold on the context usage bar, shown only once usage comes within 100K of it. When context usage crosses 960K tokens mid-turn, a forced compaction fires immediately: the current turn is interrupted and the default rule's current script is injected (user-edited, or the built-in fallback) — SDK `forceSendUserMessage` queue + send-now; PTY enqueue + sendNow ESC-interrupt + bracketed paste, never blind-write. A post-compaction latch prevents re-firing on stale readings until usage genuinely drops.
- 9acd811: fix(web+server): task panel no longer shows bare `#id` rows for label-less entries
  
  In SDK mode the HUD checklist could render rows labelled only with the raw task id even though a description was available on hover. Server `getSdkTaskSnapshot` and client `sdkTaskTracker.applySnapshot` / `restoreFromStorage` now share a predicate (`@ccv/core/sdk-task-label`) that filters out terminal entries with no displayable label (`description`/`summary` empty after trim). `TaskProgressHud`'s label and current-task fallback chain is extended to `subject || description || #taskId`, so summary-bearing entries surface their text instead of a bare id. PTY-mode stub rows are deliberately kept (a live placeholder while the next TaskUpdate lands) — the filter stays SDK-scoped.
  
  Also fixes two server-side fold bugs in the sdk-task table: (1) the LRU `delete` ran before the `get`, so `_foldSdkTask` always received `prev=undefined` and any status-only `task_updated` patch would silently replace the entry and wipe the started frame's description; (2) a `task_started` re-fire for a reused taskId now resets run-scoped state (status/summary/usage/endTime), matching the client tracker's reset semantics so a reconnect replay does not clobber the live in_progress row back to the previous run's terminal state.
  
  Coverage: `sdk-task-table.test.js`, `sdkTaskTracker.test.js`, `sdkTaskTracker-persist.test.js`, `task-progress-hud.test.js`, `sdk-task-label.test.js`.

## 1.9.37

### Patch Changes

- 1ff192b: feat(web): the mobile hamburger menu's "New workspace" entry becomes "Workspace manager", opening a two-section modal — a switch section listing the live workspaces (polled from `/api/live-processes`, incl. a synthesized bound-project row so there is always a way back) that reuses the desktop tab semantics (bound row detaches, other rows activate), and a create section handing off to the shared NewProjectModal. The mobile header project label now follows the viewed project after a switch, and the context-bar percent resets on a view switch instead of backfilling the departed project's value.
- df55d40: fix(server): model system-prompt matching now treats the model ID as structured segments instead of an opaque substring. Matching first pins the model family via the ident chain (ignoring case and any vendor prefix like `vendor/`), and the version only ranks entries within a family — it never vetoes a match, so an ID with a vendor prefix or a version bump (e.g. `vendor/DeepSeek-V4.1-Flash-1017`) now hits its family preset (`deepseek-v4-flash`), and an unseen version (e.g. `GLM-5.4` or `GLM-6`) lands on the closest entry of its family line instead of the fallback. Both layers keep the legacy substring predicate as a fallback so non-canonical names still hit. `presets/index.json` is untouched, so all `.builtin-disabled.json` tombstones stay valid.
- 0caaf96: fix(server): reconcile seed-origin per-session proxy bindings with the owning workspace's live active profile and role assignments. Previously a session's proxy binding was a one-shot snapshot taken at register/attach time and never revisited, so hot-switching a workspace's active profile left already-seeded sessions on the stale choice, and a session seeded before the workspace config existed stayed pinned to the 'max' fallback forever. Bindings now carry an `origin` provenance ('seed' vs explicit 'user'), and seed-origin bindings also record their owning workspace so a later change can re-align them; `_loadProxyProfile` re-aligns only seed-origin bindings of the current workspace on every successful load (covering both the explicit switch route and the watchFile path). Explicit session-scope choices are never overwritten; the 'max'-never-falls-back routing semantics are unchanged.
- 86514ba: fix(web): the "Context compacted" notice bar no longer persists forever. It now auto-hides when a new turn starts and offers a manual × close button, and its width matches the 800px-centered chat column instead of stretching full-width.
- 41e2b42: feat(web): collapsed tool pills now carry a one-line call summary (`Bash: Run sudo true to refresh sudo credentials`) from a per-tool summary registry (apps/web/src/utils/toolSummary.js); the "Tools used:" prefix label and its `ui.toolsUsed` key are removed. Pills stack one per line and the summary renders one shade fainter than the tool name in both themes. In merged minimal-chat runs, each turn's "Thinking" collapse label now also carries that turn's own time (same formatTime as the pill popover) so consecutive turns are distinguishable.

## 1.9.36

### Patch Changes

- 1e02d71: fix(server+web): unblock the in-app update flow when another cc-viewer instance is running. The `another_instance` hard error is replaced with a warning plus a "Continue anyway" danger button that asks for confirmation and then posts `/api/update/start` with `{ force: true }`, which bypasses the multi-instance port probe on the server. The new copy makes it explicit that continuing will restart the service and disconnect the current session and all other instances.
- 91ba13d: feat(server+web): scope the proxy hot-switch to the session (SDK instance) instead of the whole process. Previously a proxy change was a process-global: every session and every open tab picked it up on the next request, because the upstream/rewrite layers read a single global `_activeProfile` and the `proxy_profile` broadcast was unfiltered. Now each SDK session gets its own binding (an in-memory `instanceKey → { main, roles }` map, seeded at activation from the workspace-effective profile AND its stored role assignments, never persisted), the proxy and the fetch hook resolve the effective profile per-request from the request's `x-ccv-instance` header, and a change defaults to `scope: 'session'` so it only touches the current session. A "Set as global default" action still exists for the baseline that NEW sessions follow. PTY and legacy (no-scope) clients keep the previous workspace/global behavior. Bound (single-session) views resolve the current session via the server's `currentInstanceKey`, with a server-side bound-cwd fallback for session writes that arrive without a key.
- 0d496e0: fix(server): inject a placeholder ANTHROPIC_API_KEY into spawned claude children so the SDK/CLI startup "unauthenticated connectivity check" no longer reports "Not logged in / Please run /login" (or exits) when the process carries no credential of its own. In cc-viewer the real credential is injected by the proxy layer at forward time (the active profile's apiKey is decrypted from the credential vault), so the child holds none and the check always fired. New `server/lib/anthropic-auth-placeholder.js`: `ensurePlaceholderApiKey(env)` injects the placeholder only when no `ANTHROPIC_AUTH_TOKEN`/`ANTHROPIC_API_KEY` is set (never overwriting a user credential, and never creating a double-source), and `ensureApiKeyApproved(...)` records the effective key's tail in `~/.claude.json`'s `customApiKeyResponses.approved` so interactive TUI mode accepts it without a confirmation dialog. Wired into the SDK IM worker's childEnv; the proxy layer overwrites the placeholder with the real credential on outbound requests.
- 939c20f: feat(server): run IM workers (DingTalk/Feishu/WeCom/Discord) on the Claude Agent SDK instead of a node-pty-spawned `claude` CLI. The worker entry is now `ccv --im-sdk <id>` (bare `--im <id>` is kept as an alias so an older main ccv still lands on the SDK path after upgrade, and `--im-pty` remains as a hidden legacy escape hatch), booting `runImSdkMode`: same per-platform lock, `IM_<id>/` working directory, `CC_APPEND_SYSTEM.md` persona, built-in skills, 7050-7099 loopback port range and `CCV_IM_DENY=1`, but the session is a headless SDK query, so the first-run trust/bypass dialogs can no longer hang an unattended bot. The IM bridge gained optional headless deps (`sendPrompt`/`interrupt`/`isSessionAvailable`/`getReplyText`); turn-end replies use the interceptor live text with the SDK result text as fallback. Permission enforcement under `bypassPermissions`: the CLI shadows `canUseTool` in that mode (CLAUDE_SDK_CAN_USE_TOOL_SHADOWED), so the IM worker's authoritative enforcement layer is an in-process `PreToolUse` hook mounted by sdk-manager — it hard-denies the IM rule set (credential reads incl. Grep/Glob/NotebookRead, exfil/escalation Bash) and, for an unattended worker, also denies the interactive tools (AskUserQuestion/ExitPlanMode) and publish so nothing parks waiting on a human. Lock/liveness probing in the worker process manager is unchanged.
- fe6eef0: feat(web): keep the restart-and-update wait visible with a full-screen overlay. After the user confirms "Restart and update", the service is unreachable while the detached helper installs the new version and re-listens — the page used to look alive but hang, with only a small line inside a closable modal. A fixed overlay now sets the expectation up front (restart takes about 2 minutes, the page refreshes automatically), swaps to a "still waiting (up to ~15 minutes)" line once the restart outlives that window, and the UpdateModal can no longer be dismissed mid-restart (mask click, Esc and the close button are all disabled). The restart confirm no longer stays mounted on top of the overlay: its onOk no longer awaits the restart. Readiness is still detected by the existing `/api/version-info` processId poll, so no new server endpoint is needed.

## 1.9.35

### Patch Changes

- b8d5924: feat(web): file/git context menus drop "Copy Relative Path"; "Copy Path" is now type-aware — "Copy File Path" for files, "Copy Folder Path" for folders and the project-root container.
- b8d5924: feat(web): add "New Workspace (Session)" to the file explorer's folder context menu — launches a workspace rooted at the right-clicked folder directly, with the workspace-picker launch semantics (`-c` auto-continue when the folder already has logs; Electron multi-tab opens a new tab via IPC, leaving the current tab untouched).
- 4a5ea59: fix(server+web): "New Workspace (Session)" on the current project root now switches the chat view to the new instance's EMPTY session — in BOTH PTY and SDK mode.
  
  PTY: the forceNew-spawned PTY record carries a `freshLaunch` mark; `/events?project&instance` suppresses the same-cwd cold-load fallback for it (`latestMainSession` `suppressFallback`) until the instance binds its own session, so the old twin's conversation is never served — a live fresh instance takes the existing empty-view contract (`load_start{empty:true}`, live feed streams the first turn in place). The client blanks the visible conversation when pinning (`handleActivateChip(..., { blankView:true })`, after the view-cache snapshot).
  
  SDK: the cwd gets a fresh sibling generation with a NEW random instanceKey (see the sibling-sessions changeset), marked `freshLaunch` and projected through `listSdkSessions`, so the same `suppressFallback`/empty-view path applies. The mark lifts when the new generation binds its first session (writer main-turn `_onSessionResolved` → `clearSdkFreshLaunch`) or on `/resume` (switchToSession). Reused/restarted instances and header chip clicks keep today's fallback behavior.
- 4a5ea59: feat(web): the in-app file browser modal (FileBrowserModal) folder menus also offer "New Workspace (Session)" — tree rows, grid cells, and the blank-area container launch a workspace rooted at the right-clicked folder, same as the sidebar explorer. A successful in-place launch closes the modal (Electron's new-tab launch leaves it open on the untouched tab).
- 4a5ea59: feat(web): right-clicking the current project root in the file explorer's "New Workspace (Session)" now starts a brand-new session instance in that directory — a fresh claude process with no `-c`, so the two processes never share a conversation — and the view pins to the new instance. Other folders keep the picker semantics (reuse-or-spawn, `-c` iff logs exist). Electron multi-tab opens a second tab on the same directory; SDK mode spawns a same-cwd sibling session (see the sibling-sessions change).
- 4a5ea59: fix(server): same-cwd twin session isolation (write side) — when a second claude instance is spawned in the current directory (file-explorer "New Workspace (Session)" forceNew), the shared single server no longer cross-wires the two instances' logs. In-terminal /resume switches are now armed and consumed per-instance (the SessionStart hook carries the spawning PTY's instanceKey via env); metadata-less requests (heartbeat/countTokens) route per-instance instead of to the process-global last-spoke session; a same-project forceNew relaunch keeps the live twin's session bindings and owner.lock claims instead of releasing them; and resuming a conversation that a different LIVE same-cwd instance is actively writing is refused with 409 `session-owned` instead of letting two claude processes share one journal.
- 6f90439: feat(server): SDK mode — "New Workspace (Session)" on the current root is now a same-cwd SIBLING (workspace +1), not a replacement.
  
  The SDK session registry is re-keyed from cwd to instanceKey, so one cwd can host several concurrent Sessions. A forceNew launch appends a fresh random-keyed generation and leaves the existing session(s) alive — its resident query, conversation, and instanceKey are untouched — and the two surface as two switchable header tabs (`项目 [1] [2]`). A plain (non-forceNew) launch reuses/activates the cwd's stable primary (active → deterministic boot), never spawning a sibling.
  
  Isolation & safety: the launch no longer retires the surviving sibling's writer routing (that moved to the explicit close path — a random fresh key is retired, a deterministic boot key is only released so a relaunch can re-create it); the resume twin-ownership guard now sees SDK liveness (not just PTYs), tracks each conversation's ACTIVE owner (an in-memory uuid→instance registry + the writer's per-instance current-sid pointer), resolves a bare caller when the project has a single live instance, refuses ambiguous/other-owned same-cwd resumes (409), and reserves an in-flight uuid against concurrent double-resume; closing a session no longer reaps a surviving same-cwd sibling's scope/scratch state; the SDK +1 path skips the project-level writer reset that would have drained the surviving sibling's in-flight buckets; and the +1's workspace_started is tagged `sibling:true` with no global empty reload, so a non-launching client keeps viewing the live sibling. A same-cwd-ambiguous cwd/project ACTION anchor (send/Stop) falls back to the cwd's primary instead of dropping the message (Mobile/bound-view parity). `currentInstanceKey` for the bound tab is the stable primary (deterministic boot key), not the shared active pointer.
  
  Coverage: `sdk-multi-session-route.test.js` (new), `sdk-force-new.test.js` (rewritten for the sibling semantics + cwd-anchor ambiguity/primary-fallback + close retire/release), `v2-retire-instance.test.js` (+ `releaseInstance`), `resume-route.test.js`, `live-processes-close.test.js`, `sdk-session-registry.test.js`.
- 0980726: fix(server): same-cwd SDK twin [对话] panel no longer cross-talks during the bound-view hydration window.
  
  A bound-project client's `/ws/terminal` connection stamps `_ccvViewInstance` from `?instance=`, which is empty until the header's first `/api/live-processes` poll resolves `boundInstance` — during that cold-mount window the broadcast filter's "exclude only the differently-stamped" rule delivered BOTH same-cwd twins' frames (modal/queue/spinner/system rows) to the bound view. The bound identity is a deterministic function of the cwd, so the server now coheres the stamp at attach/connect time to the bound cwd's primary instanceKey (`_cohereAttachInstance`, applied at the initial upgrade and all three attach re-stamp sites) instead of waiting for the client to hydrate. Narrowing-only: an explicit instanceKey is never overridden, a non-bound project is untouched, PTY mode is unchanged (isSdkMode gate), and a single-instance cwd resolves to its only session (no twin frames exist to drop). Adds `sdk-manager.resolveBoundPrimaryInstanceKey` (deterministic-boot-first, NOT the active sibling) registered from cli.js as `setSdkResolveBoundInstanceKey`. Coverage: `ws-instance-isolation.test.js` (+ resolver unit cases, + `_cohereAttachInstance` gating cases, + cohered-stamp narrowing end-to-end).

## 1.9.34

### Patch Changes

- cb7d59e: feat(web): persist the SDK active-agents panel to localStorage so it survives browser refresh, and fix the boot-time view reset that wiped the restored panel.
- e7313de: fix(web): make the selected item in dark-mode dropdown menus legible — the file-browser sort menu painted colorPrimary text on the dark-blue selected background; override the Dropdown component token to white selected text.
- 8dddb8a: feat(web): show the current branch name at the top of the Git Changes panel (per-repo chip in multi-repo view). Explicit detached HEAD gets a fallback label; unknown states (old server, failed request) render no chip instead of a misleading label.

## 1.9.33

### Patch Changes

- Preserve the LAN `ACCESS_TOKEN` across an in-app self-update restart so an already-open page keeps working after the update. Previously the replacement process generated a fresh random token, so the old page's `?token=` URL, its `/api/version-info` recovery poll, and the `ccv_auth` login cookie were all rejected — the restart spinner hung and a manual refresh 401/502'd. The current token is now handed to the restart helper through `restart-config.json` (mode `0600`, deleted by the helper after it is read into memory, before the ready signal and `install`) and forwarded to the replacement as `CCV_ACCESS_TOKEN`; `server.js` adopts it only in the exact `randomBytes(16).toString('hex')` shape, strips the env key at module load (so the spawned `claude` child never inherits it), and falls back to a fresh random token when absent or malformed. The token is never written to `preferences.json`.
  
  Notes: preservation first takes effect from the *second* in-app update (the one that installs this change is orchestrated by the previous build). As with any value passed via exec env, the token is visible to same-user processes in the replacement's exec-time environment block and in the brief pre-import `npm root -g`/`which` probes; same-user processes already have full loopback access, so no privilege boundary is crossed. A side effect of honoring the env var is that exporting `CCV_ACCESS_TOKEN` manually would pin the token across starts (rotation only resumes once it is unset); otherwise the token still rotates on a manual stop/start. Adds `lib/access-token.js` plus `access-token.test.js`, `server-access-token-env.test.js`, and extended `restart-helper.test.js` coverage.

## 1.9.32

### Patch Changes

- 2c32298: File browser modal: back/forward navigation history (Alt+←/→, Cmd/Ctrl+[/]), address bar (double-click the breadcrumb blank area or Ctrl/Cmd+L to edit; supports relative + absolute paths, file paths locate and preview), list/grid view toggle with per-directory preference memory, server-driven sorting by name/size/modified-time (the list view shows sortable column headers), and a current-folder filename filter with inline highlighting.

## 1.9.31

### Patch Changes

- 73b9a1d: Sidebar scheduled-task quick list with live countdown, UI polish, and updated auto-approve defaults.

## 1.9.30

### Patch Changes

- 72f0393: feat(web): add a copy-markdown button to concept-doc modal titles. Concept help popups (UltraPlan, Tools, CustomUltraplanExpert, etc.) and the system-text parameter-docs modal now show a small copy icon next to the title that writes the document's markdown source to the clipboard. Works over plain HTTP via the shared `copyTextToClipboard` helper.
- 495931d: feat(web+server): open the persistent-memory folder in the in-app file browser. The folder icon next to "Persistent memory" now opens the project's memory directory in the built-in FileBrowserModal (rooted at the memory dir itself) instead of the OS file manager, so it works for remote/headless servers. The directory is auto-created on first open, mirroring the previous behavior.
- 06be1ce: fix(server): in-app self-update no longer fails on registries that 302 the `.tgz` to a CDN. `downloadRelease` was fetching with `redirect: 'error'`, which undici rejects on any redirect as "unexpected redirect" → top-level "fetch failed". Now uses `redirect: 'follow'`; integrity is still enforced by the existing `verifyDigest` check, so following redirects does not widen the attack surface. Adds a regression test asserting the fetch flag.

## 1.9.29

### Patch Changes

- 8f1d345: fix(web): 活跃代理卡片显示修复——(1) `deriveActiveAgents` 新增防御性过滤，无 `promptSnippet` 的 agent task 不计入活跃集合；(2) `buildAgentToolUseMap` 索引整个 transcript 的 Agent/Task tool_use（含 teammate 派生的嵌套 subagent），嵌套 subagent 现在显示真实名字而非短 description。
- 478268a: feat(web): 框选 assistant 消息复制时自动转回 markdown 源码(text/plain)+ 渲染 HTML(text/html);`data-md-file` 本地链接还原为角括号包裹的 `[text](<path>)`。Coverage: `markdown-copy.test.js`.
- 1b3c226: feat(web): 「添加到对话」覆盖 Edit/Write 代码 diff、工具卡片参数区（Agent 等的 prompt/description 等 KV 文本）与 AskUserQuestion 交互卡片（问题 + 选项文本）；diff 按选中可见纯代码文本引用（不含行号/+/- 前缀与文件路径）；选项行拖选文本时不会误触切换选项。Coverage: `chat-quote-i18n.test.js`.
- 2e09d30: feat(web): 选中助手回复文字弹出「添加到对话」，作为引用 chip 插入输入框并随消息以 `> ` 引用块发送。Coverage: `chat-quote-i18n.test.js`.
- 8f1d345: feat(web): --sdk 模式（及 --terminal 终端隐藏时）将「用户 Prompt 导航」入口从左侧栏移至对话输入框内（点击弹 Popover），语音输入按钮从输入框左侧移到右侧模型 chip 与发送按钮之间；--terminal 终端显示时与移动端布局保持原状。

## 1.9.28

### Patch Changes

- 9753137: feat(web): **`--sdk` 活跃 SubAgent/Teammate 浮条改为可折叠卡片列表** — 对话面板右上角浮层由 24px 头像条改为标题 + 数量 + 行列表（状态点、名称、当前工具、耗时）；移除 (ALL) 按钮与点击头像过滤对话；有活跃代理时显示、结束自动消失，与角色筛选互斥。WS 重连后卡片保留当前工具标签、且不再重置已运行耗时。
- add350b: fix(web): **SDK 模式代理热切换隐藏 Teammate 角色** — `ccv --sdk` 无 PTY、无法唤起 Teammate，角色分工区与其徽章在该模式下不再渲染 Teammate 行，仅保留主 Agent / 子 Agent；PTY 模式行为不变。
- 5fc4c75: style(web): **统一 Git 变更 / 文件浏览器刷新按钮样式** — 两处头部刷新按钮从自绘 SVG 的 RefreshIcon 换成与「上下文消耗」同款的 antd text 小按钮 + ReloadOutlined，压缩至 16×16 贴合 11px 标题栏；点击后无限旋转 loading 直到刷新完成（仅手动点击时转，工具/重命名等其它触发源不触发按钮 loading）。
- bde0244: fix(server): **WS-mux 冷加载背压卡死修复（1011 queue-overflow → 会话区空白）** — 冷加载历史经 WS-mux 一次推送数十 MB 突发，触发队列上限导致连接以 1011 关闭、页面收不到 load_end、刷新后仍空白。重构 mux 背压为自包含 pump（排队必有驱动、泵出字节才算进展的双时钟看门狗、有余量才发 drain、ping/pong/open-ack 绕过数据队列）,v3 冷加载/shard/attach-buffer flush 全部改为信用式逐帧 await,attach 缓冲与 mux 队列统一按字节核算；压缩 SSE 路径的 drain 等待同时监听 socket 与 encoder，消除冷加载卡顿。

## 1.9.27

### Patch Changes

- dd87093: 修复服务端自动审批（Plan 自动批准 / 问答题自动托管）实质推进后，客户端弹窗与待审批/待回答状态不关闭的问题。instant 档下 pending 与 resolved 帧同一 tick 连发，React 18 批处理使 resolved 分支读到未提交的 pending（null）而空操作；现改为函数式 setState 在最新 state 内按 id 匹配清除。同时让带 id 的审批终态帧（resolved/timeout）绕过视图收窄全量广播，避免连接戳失配时丢失唯一关闭信号。
- a2f5cd4: feat(web): GIT 变更面板（工作树变更与本地未推送 commit）中的文件与文件夹支持拖拽到终端或对话输入框，行为与文件浏览器一致。拖入终端追加转义路径（不发送回车），拖入对话输入框作为附件；拖拽未推送 commit 行本身则传入该 commit id；重命名/复制条目因无有效路径不可拖。文件行右键菜单补齐「添加到对话 / 插入路径到对话」，提供键盘可达的等价能力。

## 1.9.26

### Patch Changes

- 20313b2: 新增音频文件在线预览：MP3/WAV/OGG/OGA/M4A/AAC/FLAC/Opus 通过专用流式路由支持单区间 Range(206/416/304/If-Range),前端原生 <audio> 播放,失败时提供下载回退。
- 1875837: 新增「完全免审批」权限自动审批档位（-2）：在免审批基础上额外放行默认硬拦截的高危命令（rm -rf（删除文件）、npm publish 等），仅建议隔离容器使用；从任意入口（快捷菜单或设置面板）选择该档都会弹 danger 确认（默认聚焦取消），快捷菜单权限行另有 (?) 帮助说明两档差异并红色标注该档位，Plan 自动审批不提供该档。
- ec14cd0: 修复 SDK 模式血条（上下文消耗）停滞不更新：/ws/terminal 增加应用层 ping（建连即发 + 每 25s）与客户端 45s 空闲看门狗（含 10s 握手超时），半开断连可自动重连恢复；上下文拉取增加 15s 超时；异常未来时间戳可自愈；断连期间已输入未发送的队列在重连后恢复。
- 919fded: 修复慢上游提示在客户端断连或转发异常后残留的问题；重连或切回视图时恢复仍在等待的提示。
- 18bd742: 新增字幕文件在线预览：SRT/VTT/ASS/SSA 解析时间区间为列表/原文双视图，复用压缩包 BOM/UTF-16/GBK/Latin-1 解码（顺带修复其 Latin-1 回退的 ReferenceError），超 1MiB/3000 条截断提示，纯文本渲染不执行标签。图片预览扩展名补充 APNG/JFIF（TIFF/HEIC 归类图片但保持下载回退）。

## 1.9.25

### Patch Changes

- 6e3c93c: Add explicit npm updates with download progress, verified installation, and an optional CLI restart.

## 1.9.24

### Patch Changes

- 91a523d: feat: add read-only ZIP/TAR/GZIP/TGZ archive preview across file viewers.
- 6081b5d: feat(ask): 新增「问答题自动托管」— 快捷设置(权限/Plan 自动审批同级)支持 0/10/20/30 分钟或不托管;服务端到点自动回答 AskUserQuestion(优先选带「推荐」标记项,否则第一项,18 语言词表),无浏览器连接也生效;弹窗倒计时可取消托管(仅本题),截止前手动回答优先。
- ea995f3: feat(web): 支持将侧栏文件拖入终端追加路径，或拖入对话输入框作为路径附件。
- beaa2e8: feat(web): 支持将侧栏文件夹拖入终端输入路径，或在对话中显示文件夹路径附件。
- 839f0f8: fix(kimi-k3): Kimi K3 system prompt 新增「工具错误处理(熔断)」段 — 报错先诊断再行动、参数非法不重发、同工具同参数最多重试 1 次、连续失败 2 次立即停手向用户报告，修复 TaskUpdate 空调用死循环。
- f96811c: Unify file preview classification across platforms and add read-only download fallbacks for binary files and pending media, font, and PDF viewers. Preview BOM-marked UTF-16 text read-only; legacy encodings fall back to download.
- a6b82f1: feat(web): 文件搜索并入文件浏览器面板 — 左侧栏放大镜入口移除，改为文件浏览器标题栏刷新旁的放大镜开关；点击后搜索在文件树下方同面板展开（按钮变蓝），再次点击关闭；树与搜索之间的分界线可上下拖拽调整比例（35%–80%）；点击搜索结果联动展开文件树定位；浏览器刷新后保持搜索面板开启状态与已输入内容。
- d6ec38b: feat(header): 系统提示词生效后不再自动固定到顶部导航栏 — 移除「系统提示词修改」入口的自动露出机制(含 Electron 原生 tab bar)，入口统一走汉堡菜单或手动钉住。

  feat(chat): 「查看用户 Prompt」入口从汉堡菜单移除，迁移到左侧头像导航的「用户 Prompt 导航」气泡标题栏「more」按钮，弹窗内容与原汇总弹窗一致。

## 1.9.23

### Patch Changes

- 2ea7e99: feat(web): 定时任务「一次性」调度新增快捷时间按钮（5分钟/10分钟/30分钟/1小时/3小时后），点击按当前时间+偏移自动填好日期时间，按钮 12px 浅灰、hover 变色，双皮肤配色适配。

## 1.9.22

### Patch Changes

- 57c732d: feat(server): add `CCV_BASE_URL` for cloud reverse-proxy deployment — one env var accepts `host/path`, `/path`, `scheme://host/path`, or protocol-relative `//host/path` (ws/wss normalized to http/https). The extracted path prefix drives the existing base-path machinery (HTTP/WS prefix strip, `<base href>` + `window.__CCV_BASE_PATH__` injection, plugin mounts, startup/QR URLs), matching both literal `{token}` segments and their percent-encoded request forms; the bare prefix (no trailing slash) now serves the app root (`/`). When a host is present it is merged into the Host allowlist and used to build external links (startup `External:` line, browser auto-open, `/api/local-url` QR link) with scheme resolution: explicit > `X-Forwarded-Proto` > default `https`, always carrying ccv's own `?token=`. `CCV_BASE_URL` takes precedence over `CCV_BASE_PATH`; invalid values fall back with a warning (4 new i18n keys × 18 locales). Also fixes: the password login page posting to an unprefixed endpoint behind a prefix-preserving proxy, i18n interpolation re-substituting a `{token}` path segment with the access token, and plugin cookie `Path` now uses the wire-encoded prefix. Docs: `docs/base-url.md` / `docs/base-url.zh.md`.
- b23c137: fix(logs): auto-shard oversized session logs by prompt count + manual per-shard "load earlier history"
  
  Once a session's main conversation passes 2000 user prompts, the writer archives the current content into the session's OWN `parts/<N>/` subdir at a quiescent request boundary (no in-flight request, idle write queue) — cutting at a whole user-prompt→loop boundary so every part holds complete turns — and a fresh skeleton keeps writing at the root (journal seq stays continuous; meta identity/leader/cwd carried over). The session stays ONE folder: copy/download/delete carry all of its history. Cold load / startup now read only the latest shard; older shards load on demand via a top "load earlier history" button that walks a seq cursor across shards and prepends them. Fixes the 653MB-log startup freeze (the cold-load replay parsed the whole dir into memory and stalled the event loop). Deleting a session carries its whole history.
- ff0fe1b: fix(web): keep pasted composer images across incoming chat updates
  
  `ChatView.componentDidUpdate` cleared `pendingImages` on every `mainAgentSessions` reference change, but the merge returns a fresh outer array on every streaming tick — so a pasted image was wiped as soon as the next request arrived. The clear now runs only when the session-list identity actually changes (stable per-session ids compared by value, so same-conversation rebuilds like in-place tail replacement, cold-load replays, and shard prepends keep attachments), plus on real view/workspace switches.

## 1.9.21

### Patch Changes

- fix(web): **GIT 变更冲突状态徽标以红色显示** — `UU`/`AA`/`DD`/`AU`/`UA`/`DU`/`UD` 等未合并(冲突)porcelain 状态此前未在 `STATUS_COLORS` 配色表中，落到 `#888` 灰色兜底难以察觉；现统一映射为与 `D` 相同的红色 `#f14c4c`，冲突文件在变更树中一眼可辨。
- 1bfc158: fix(web): **`--sdk` 模式 [终端] 窗口开关状态跨刷新记住** — SDK scratch 终端此前只在 `App.state.scratchOpen` 内存里翻转（默认 false），刷新即丢；PTY 终端只是默认值 `true` 才"显得"被记住。现按全局 `ccv_` 面板开关惯例（同 `ccv_fileExplorerOpen`/`ccv_gitChangesOpen`）：`App` 构造时从 `localStorage['ccv_scratchOpen']` 恢复，两处 toggle（Header 按钮 + 聊天右缘箭头）统一走 `_setScratchOpen` 写回存储。全局共享一份、首次默认关；刻意不复用 PTY 面板内嵌 scratch 的 `cc-viewer-scratch-open`（不同面板，避免跨模式耦合）。Coverage: `scratch-open-persist.test.js`.

## 1.9.20

### Patch Changes

- d90ac95: fix(web): **SubAgent 空白 `chat-boxer` 气泡** — 纯空白 text block（`'   '`/`'\n\n'`）为 truthy，能穿过两条共享渲染路径的 `if (tb.text)`/`if (!block.text)` 判断，但 `renderAssistantText` 解析后 segments 为空；wrapper `<div className="chat-boxer">` 仍被无条件创建，而 `.chat-boxer` 无子节点也有背景/边框/padding，遂渲染为可见空气泡。主消息因 `isSystemText` 预过滤掩盖了它，SubAgent/Teammate 的 `respContent` 原样透传才暴露。修复落在共享渲染层：legacy 与 web-search in-order 两条路径都在 `renderAssistantText` 之后、创建 `chat-boxer` 之前按 `segments.length === 0` 跳过——同时覆盖 Main/SubAgent/TeamSessionPanel/Last Response/merged run，且合法空 system-tag（非空 segments）不误删。
- 2ea5181: fix(sdk+web): **CR 后续修复（慢上游提示健壮性 + 若干 P2）** — 慢上游在途提示：toast 加 90s 兜底时长 + 切工作区/卸载即销毁（不再永不消失）；按 requestId 计数避免并发慢请求互相覆盖；`waitingMs` 由客户端按 5s 自增刷新（不再冻结在 30s）；server 侧 cwd 回退仅当未上报 instance（定时任务 ephemeral 会话不再误判为前台等待）；计时改为收到首个 body chunk 才停表（原来量到 headers 为止）。composer pad 模式 max-height 提到 268px（12 行），JS clamp 不再重复减 padding。sdkTaskTracker 增加工作区 owner 感知（切工作区不再串上个项目清单）+ 全终态时 `task_started` 开新批次（跨轮不再累积）。`Teammate.md` 18 locale ×2 树去除不存在的 `TeamCreate`/`TeamDelete` 引用并加负向断言。mobile 触摸滚动修多指→单指过渡的视口跳动。
- c29af25: fix(web): **修复文件浏览器树在子目录下单击打开错误路径（双重前缀）** — 树行的 `childPath` 已是带前缀的根路径，`openTreeFile` 却把它塞进 `item.name` 让 `openItem` 再拼一次 `currentPath`，子目录下单击得到 `skills/skills/foo/...`。改为 `openItem` 接受可选的显式根路径，树直接传入，网格仍按 `currentPath` 推导。
  
  fix(server): **`meta-rows.js` convSeqs 收敛合并为单遍扫描并恢复事件循环 yield** — 快照扫描已解析过的行被 coverage 段再次 `JSON.parse`，且循环无 `yieldLoop()`，在每次 `/events` 冷加载热路径上叠加 O(window 字节) 的同步解析。合并进现有扫描单遍收集。
  
  fix(web): **`ToolFileChangeController._toolUseMap` 随 LRU 砍头同步清理** — 持久 `Map` 存每个 tool_use 的 `{name, input}`（Write 的 input 是整个文件内容），`_processedToolIds` 有 20000 条 LRU 上限而 map 无对应清理，长会话/长开 tab 内存无限累积。砍头时同步删除 map 中被砍 id 的条目。
  
  fix(web): **审批 dismissal 守卫两处收紧** — `_setApprovalKind` 之前把任意 truthy `reason` 当合成清除（未知 reason 会静默清掉 pending 且抹掉 dismissal），改为仅 `reason === 'view-switch'`；`ChatView` 的 `_approvalViewSwitchClear` 由单布尔改为按 ptyPlan/ask 槽位记录并在 constructor 初始化，修复同一次 view-switch 同时清两个槽位时后者误判真清、重开已最小化弹窗的问题。
  
  test(server): **补 SDK 活性两分支用例** — 审批 settle 后 watchdog 重新武装（child 沉默 → 两次探针超时判死）；lost-result backstop 武装后仍有新消息到达时释放 turn-stuck 误判（`_inboundMsgSeq` 守护）。Coverage: `sdk-manager-query.test.js`, `sdk-manager-lost-result.test.js`.
- 0cde7d1: fix(web+sdk): 慢上游提示与 SDK 任务 HUD 审查修复 — `server.js` 补 `setSlowUpstreamListener` 缺失 import（否则模块加载即崩）。慢上游提示改为作用域精确匹配（按请求自带的 `x-ccv-project-dir`/`x-ccv-instance`，而非进程级绑定项目，多工作区不再串台），经 `broadcastWsMessage` 做服务端视图路由；toast 改为常驻直到请求完结（新增 `sdk-slow-upstream-resolved` 帧主动关闭），`waitingMs` 用真实已等待时长。SDK 任务 HUD：sessionId 变更时立即清空旧清单；任务失败/被杀/停止（failed/killed/stopped）渲染为失败态（红色 ✕）而非"已完成"；SDK 模式下忽略 hook 空快照避免覆盖 HUD。
- 99256ac: fix(web): **`--sdk` 模式手机端终端对齐桌面 scratch 终端** — 之前手机 overlay 挂的是无主 PTY 的普通 TerminalPanel（服务端丢弃 input/resize），表现为空白 xterm + 死键栏；且 scratchOnly 分支的 phone gate 让 tab UI 完全不渲染。现 Mobile overlay 在 sdkMode 下改挂 `scratchOnly` 面板（key 强制 remount 防主 xterm 泄漏），去掉 scratchOnly 的 phone gate 并加底部虚拟键栏（直连 active tab 的 `/ws/terminal-scratch`），ScratchTerminal 补齐手机适配（60 列固定布局量容器、触摸滚动、字体与水位对齐主面板、visualViewport 软键盘重排），手机（非 iPad）tab 栏转横向（JS 设备判定，与 aria-orientation 同源）。ChatView 内嵌面板在 Mobile 树整体关闭（含 PTY 模式），消除双挂。终端切换/新增/关闭与桌面一致（同一 localStorage tab 组）。
- 6b34032: feat(sdk): **慢上游在途提示** — 修复“发出去后界面死寂数分钟”的可观测缺口。LLM 请求等上游首字节超过 30s 时，代理经 proxy-stats 监听器发信号，server.js（已合法持有 sdk-manager 访问器与 terminal WS，不新增跨层 import）在该工作区有活跃 SDK 会话时广播作用域化 `sdk-slow-upstream` 帧，前端 toast“模型响应缓慢，已等待 Ns，仍在等待…”。utility 探针（count_tokens / sdk 心跳）豁免；PTY/proxy-only 进程无监听器时为零成本 no-op。背景：一个 ECONNRESET 前的请求曾挂 164s 无任何 UI 反馈——CLI 重试只针对已完结的失败、代理重试只针对已完结的响应，两层都合法地空闲，用户只能干看。
- 0cde7d1: feat(web): **SDK 模式接通任务清单 HUD** — `--sdk` 下 TaskProgressHud 不再缺席。新增 `sdkTaskTracker` 消费 server 转发的 WS `sdk-task` 帧（task_started/progress/updated/notification），客户端归并为 taskStore 兼容快照，HUD 直接复用现有渲染。含 `_sdkFrameMatchesView` 视图守卫、sessionId 变更自动重置、task_started re-fire 状态复位。PTY 模式零影响（sdk-task 帧仅 SDK 模式产生）。
- 92ed9bc: fix(content): 统一 UltraReview 提示词为无 TeamCreate 的新版 — codeExpert 评审段改为「用 Agent 工具构建 team(teammate 有 name,subagent 没有）→ 多角色评审 → P0/P1 修复、P2 辩证处理 → 完成后逐一通知 teammate 退出」；同步清除 codeExpert/customContent 预填样板及 CustomUltraplanExpert 内嵌提示词工具清单里残留的 `TeamCreate` 引用（该工具不存在）。覆盖 18 个 locale 的 UltraPlan.md / CustomUltraplanExpert.md、`code-expert.json`、`ultraplanTemplates.js` 与 i18n 预填骨架（`ultraplan-origin.md` 整体重写为新版）。

## 1.9.19

### Patch Changes

- ef5fc8b: feat(server+web): **SDK 模式 Agent-Loop 感知修复与权威轮次边界** — 解决 SDK 模式下「Loop 是否还在执行」体感不准：spinner 此前只靠单次 API 粒度的网络信号+无 turn 关联的会话状态，迟到 idle 会清掉新回合；轮次结束靠 10s 防抖 turn_end，后台任务 `task-notification` 伪 result 会触发幻影结束。
  
  - **活性信号**：SDK 消息流（assistant/user/tool_progress/task_*/api_retry/compact 等非边界消息）按 ≤1/s 合并为 `sdk-session-state` 活性帧（heartbeat+activity），覆盖代理层看不见的工具/压缩阶段；零额外子进程 IPC（未启用逐 token 的 includePartialMessages）。
  - **Turn 关联**：`sdk-session-state` 携带 `turnId` + 墙钟 `turnStartedAt`；服务端丢弃 head 回合未被 CLI 确认 running 的迟到 idle（承重门控），前端按 epoch 守卫丢弃传输重排的旧帧；lost-result 兜底在 armed 后有新活动时 disarm（缓解「新回合 running 先于旧 idle」时的误判）。
  - **权威 loopEnd**：新增 `agent_loop_start`/`agent_loop_end` SSE 帧；SDK 从真 result（过滤 `origin.kind==='task-notification'`）立即发出、绕过防抖；PTY 从 UserPromptSubmit 上升沿/打断、`_emitTurnEnd`（防抖后）发出，两模式统一。修复伪 result 幻影 turn_end。
  - **spinner 即亮**：prompt/push 即刻点亮，不等首个 API 调用。
  - **语音播报**：新增 `agentLoopStart`/`agentLoopEnd` 事件（默认关闭，opt-in）；`agentLoopEnd` 复用各语音包 turnEnd 录音，`agentLoopStart` 为新生成短提示音；18 语言；按 turnId 去重，实际播放后抑制同边界 `turnEnd` 语音（防双响）。
  - **插件**：新增 `onAgentLoopStart`/`onAgentLoopEnd` parallel hook（PTY+SDK 双路径同点触发，payload 含 mode/turnId/turnStartedAt/reason）；service 插件 `ctx.events.on` 增加 `agent_loop_start`/`agent_loop_end`。
  
  Coverage: `sdk-agent-loop.test.js`, `agent-loop-server-events.test.js`, `agent-loop-voice.test.js`, `sdk-session-state.test.js`, `plugin-runtime.test.js`, `voice-pack-events.test.js`, `voice-pack-manager.test.js`, `turn-active-gating.test.js`, `stop-button-turn-active.test.js`.
- bd32d02: fix(server): **打开有预载历史的项目（SDK 模式）后发新消息不刷新对话画面** — 历史会话目录被 live-feed 重连时以 `suppressExisting` 同步种子读取，把 attach 前已落盘的新消息当历史吞掉（offset 越过、永不重读），画面冻结在预载历史上、仅刷新可见。改为按 feed 上次观察到的字节水位线抑制：种子只读到水位线、其后内容按 live 广播（既不错吞新消息，也不重放历史）。Coverage: `v2-live-feed.test.js`.
- 7641f51: fix(server): **修复丢失 result 兜底误吞下一回合 result** — v1.9.18 的丢失 result 兜底在强制结算时用计数器 `_lateResultTombstones` 记「迟到的 result 待丢弃」，但它只在 teardown/reset 时清零、开新回合不清。result 真丢（永不到）时，这个计数残留并吞掉下一回合的正常 result（不发 turn_end），5 秒后该回合又被误判 turn-stuck 提示重试——尽管内容已落盘。改为代际 guard：被强制结算的回合记录其 epoch，迟到 result 只在无活回合可归属时丢弃；新回合的 result 正常配对、旧债即时作废。Coverage: `sdk-manager-lost-result.test.js`.
  
  fix(server): **修复首次 `ccv --sdk` 首回合对话卡渲染、刷新才恢复** — `/events` 冷加载刻意等历史发完才把客户端加进广播列表（防闪烁），但「冷读冻结快照 → 注册」这段窗口内的 live 增量既不在快照也不广播给该客户端，且无重放；首回合独占「冷加载慢 + 首数据晚」恰好落入窗口，只能刷新补。现加 attach buffer：冷加载期间挂一个带相同视图戳的缓冲代理入广播列表，窗口增量入队，load_end 后按序回放再换真实客户端；`v3_conv` 按冷包 coverage 去重（客户端 conv 重放非幂等）。Coverage: `sse-attach-buffer.test.js`, `events-attach-buffer.test.js`.

## 1.9.18

### Patch Changes

- 208f134: fix(server+web): 修复三处 fork 评审发现的上游缺陷 —— ① target 模式经 /api/file-content 保存"新文件"必 403（containment realpath 对不存在叶子返回 false，现容忍新叶子：realpath 最近存在祖先后做纯前缀比对）；② WS 闪断重连同 id 的 SDK plan 弹窗被重新弹开（_setApprovalKind null→id 过渡误清 dismiss，现仅真·新 id 替换才清，策略抽为 shouldWipeApprovalDismissal 纯函数）；③ ApprovalModal ptyPlan fallback 硬编码 countdown=null 致后台自动审批静默无取消入口，现由 payload 的 autoApproveAt 驱动显示倒计时与取消。
- cdf05bf: feat(server+web): 502/网络错误内联重试反馈 —— CLI 重试时即在出错消息后内联显示「正在重试 N/max」；重试耗尽后出现「重试」按钮，点击从断点续跑当前中断的生成（不重发原文），成功后提醒条消失。
- 77b61bd: fix(server+web): 韧性小修 —— WS 断开时发送消息给出失败提示且保留草稿；审批类插件 hook 加 15s 超时回落正常审批弹窗；SSE 预算耗尽后每 30s 慢重连并提示；off 模式 LLM 流加空闲看门狗（默认 5 分钟，可配 0 关闭）。
- 84e65cd: fix(server+web): SDK 韧性修复 —— 卡死回合改为按活性探活判死（不再按静默时长误杀长任务）；切回工作区恢复待审批 ask/perm；工作区 stop→重launch 后恢复 SDK 回调；长回合期间 Stop 按钮常显。

## 1.9.17

### Patch Changes

- ebfcbae: fix(web): 「最新回复」与对话末条重复时整块隐藏 —— 当最后一轮回复已回显进对话消息、且与「最新回复」为同一轮（text 正文一致且 tool_use id 序列一致）时，不再重复渲染「最新回复」模块；仅当 LR 不独占任何待审批交互卡片时才隐藏，未回显进对话的最新回复仍正常显示。
- 282306a: fix(web): SDK 模式 Plan 审批改用独立 plan 卡片弹窗 —— ExitPlanMode 审批复用 PTY 的 planModeBox 卡片样式 + 全局 ApprovalModal 弹窗，与权限审批面板彻底分离；决议仍走 sdk-plan-answer 协议不变。卡片兜底确保 plan 弹窗在 transcript 卡片未挂载时也可操作。
- 3d65bed: fix(web): SDK 模式打开终端不再隐藏对话输入框血条 —— 血条随对话输入框保持显示，与 scratch 终端开合无关；PTY 模式终端打开时血条仍迁移到终端工具栏。
- 7a75e1b: feat(web+server): CLAUDE.md/skill 文件浏览器弹窗支持右键菜单与预览编辑。新增 `/api/target-*` 写路由，从 target 身份服务端重新解析导航根（admin+同源校验、realpath 容器内校验、符号链接拒绝、`isWriteAllowed` 写策略兜底 ~/.claude 凭据/敏感前缀目录/LOG_DIR/备份目录，rename/delete 均做子树扫描防止绕过）。OS「在系统中展示/在终端中打开」逻辑抽取为共享 helper 供项目与 target 路由复用。拖拽/上传/移动仍保持只读。

## 1.9.16

### Patch Changes

- 15751cf: Add a no-auto-real-environment-verification rule to the built-in kimi-k3 system prompt preset.
- 566ade1: Add read-only folder browsing from CLAUDE.md details and directory-backed skills. Harden the new endpoint behind admin + same-origin checks, cap navigation depth and entries per directory, scope skill toggle/delete to the viewed project, and route errno failures to proper 4xx statuses.
- 1e0edc0: Move the queue send-now "追加中…" chip inline after the user-bubble timestamp and clear the optimistic placeholder as soon as the dispatch leaves the server queue (plus a bounded 30s sweep), fixing placeholders that stuck until refresh in pinned/attached views.
- 5e50112: fix(server+web): 计划/权限自动审批倒计时下沉到服务端——按用户设定从请求到达起算（服务端 N+1s 兜底），客户端未打开/断连/后台标签节流时也能按时自动批准；客户端取消（新增 perm-hook-auto-cancel，sdk-plan-auto-cancel 改为真实取消服务端计时器）会销毁服务端计时器并保持待手动审批；重放帧携带服务端截止时间（autoApproveAt）与取消状态，重连后显示剩余时间而不是重置满额；客户端倒计时改为 wall-clock 驱动（后台标签不再停滞）；SDK perm/ask 帧补 instanceKey（多实例重放不再丢失）；sdk-plan-answer 仅在真正解决后才广播 resolved。
  
  行为变化：未查看的工作区的待审批请求现在也会按设定由服务端自动批准（此前只在被查看的客户端倒计时到点才批准）。安全底线：npm publish 与无人值守计划任务（scheduled-task）不走服务端自动批准，始终等待人工/5min 超时。PTY(终端 CLI) 计划的按键注入仍为客户端路径。
- 134a0de: Update the UltraReview preset default prompt (all 18 locales) and the UltraReview section of the codeExpert ultraplan template: build the review team with named Agent teammates (no TeamCreate/TeamDelete dependency), handle multiple repositories as separate tasks, fix all P0/P1 findings and evaluate P2 dialectically (consulting the user via AskUserQuestion for special decisions), and close the team by notifying each teammate to exit.

## 1.9.15

### Patch Changes

- ab1b89e: Fix file-browser mutations following the viewed project instead of the bound project, including scoped downloads/previews, symlink-safe imports, and platform-specific rename/terminal handling.
- 5ee6739: Merge SDK context usage into desktop and mobile blood bars with category composition, memory and skill costs, and view-scoped refresh while preserving the full network panel and PTY behavior.
- 9c36b5b: Keep context-usage category colors consistent across the bar, legend, and grid, distinguish partial and free cells, and restore panel scrolling after expanding detail sections.
- 1aca9b5: Restore mid-task user prompts in conversation without changing model packets, keep queue snapshots scoped to the viewed session, and disable queue actions while messages are being dispatched. Preserve SDK follow-up prompts appended to existing message blocks and recover text sharing a block with an interrupt marker. Show send-now prompts immediately in the conversation and reconcile them with the real transcript. Render SDK content-block prompts safely without duplicating incremental bubbles, terminate dead PTY queue targets without blocking other sessions, and bound SDK dispatch retries.
- 91b0055: Support Plan auto-approval in SDK mode with countdown, cancellation, and view-scoped approval.
- d89aa3b: Restore response thinking to its corresponding assistant turns in SDK chat while preserving message history and Last Response deduplication. Associate responses using verified carrier provenance, prevent cross-session or future-response mismatches, and retain required sources across project view-cache windows.

## 1.9.14

### Patch Changes

- 6363a51: Recognize K3/K4 model variants, including k3.1-pro and k3.1-pro-highspeed, as Kimi models. Match these K3 aliases to the Kimi K3 system prompt, which now skips the Anthropic-specific claude-api skill for local model classification tasks.
- 6bc7781: Make resume-route tests select PTY mode explicitly and cover the anchor-aware injection dependency.

## 1.9.13

### Patch Changes

- 117ee25: fix(web): stop the floating input stack's gradient at the chat message list's measured scrollbar gutter, so the right-side vertical scrollbar stays fully visible on classic-scrollbar platforms; overlay-scrollbar layouts measure 0 and keep the full-width fade.
- 177b85d: feat(server+web): **新增「设置定时任务」** — 「+」菜单（聊天输入栏与终端工具栏）新增定时任务管理弹窗：按预设（每小时/每天/工作日/每周）、自定义 cron 或一次性时间，到点把一条 prompt 注入当前活会话，或新建独立 headless SDK 会话运行。任务定义与调度状态持久化在 `preferences.json`（`scheduledTasks` 键，strict 写 + prefs GET/POST/fork 全路径剥离 + 文件 API/IM 拒读拒写），运行历史独立存 `scheduled-task-runs.json`（每任务最近 20 条，claimRunId 幂等）；服务端 10s tick 调度、跨进程文件锁认领防重复、重启/睡眠后 7 天内补跑最近一次；支持 Run now、暂停/恢复、删除（独立会话任务可跳转对应会话）。触发静默进行，失败/完成经 SSE 弹 toast。Coverage: `cron.test.js`, `schedule-model.test.js`, `scheduled-task-store.test.js`, `scheduled-task-scheduler.test.js`, `scheduled-task-executor.test.js`, `scheduled-task-routes.test.js`, `scheduled-task-runs-store.test.js`, `sdk-manager-ephemeral.test.js`, `schedule-description.test.js`, `schedule-i18n.test.js`, `schedule-modal-anchor.test.js`, `json-store.test.js`, `file-access-policy.test.js`, `api-preferences-gap.test.js`, `project-prefs.test.js`, `im-deny.test.js`.

## 1.9.12

### Patch Changes

- 117ee25: fix(web): stop the floating input stack's gradient at the chat message list's measured scrollbar gutter, so the right-side vertical scrollbar stays fully visible on classic-scrollbar platforms; overlay-scrollbar layouts measure 0 and keep the full-width fade.

## 1.9.11

### Patch Changes

- 3bd2aa9: fix(web): clamp the composer's suggested-input ghost to two lines with an ellipsis and raise the input box to a two-line floor whenever the suggestion needs it, so long suggestions no longer paint over the mic/context/send toolbar row.
- c66b5fe: feat(web): move the proxy hot-switch chip (and its SDK launch-model fallback) out of the PC header into the chat input bar — it sits right of the Enter hint, next to the send button. In PTY mode with the terminal open (input bar unmounted) the chip returns to its old header slot as a fallback so the entry never disappears; it shows in `--sdk` mode too. iPad gains the chip in pad view (default iPad keeps the phone layout, entry via the hamburger menu); pure-mobile layout is unchanged. The header no longer shows the chip permanently (only as the PTY-terminal-open fallback); header/menu ProxyModal entries are retained; Electron native-tab mode does not show the chip.

## 1.9.10

### Patch Changes

- 45bfa41: fix(server): gate all `[ccv:*]` diagnostic console output on `CCV_DEBUG` so a down/flaky upstream or other recoverable noise no longer spams the terminal; set `CCV_DEBUG=1` to restore the previous per-tag capped logging.
- 58493d1: feat(server+web): directory-shaped service plugins — independent child-process HTTP/WS services mounted on the main port under `/plugins/<name>/*`, full activate/deactivate/onError lifecycle with hot reload, plus remote React component panels hot-mounted into the web UI (desktop modal + mobile overlay) via `window.CCV.registerPanel`. Third-party docs: `docs/plugin-services.md` / `docs/plugin-services.zh.md`.
- 9b1bb4e: fix(sdk): render turn/query failures as persistent, count-merged rows in the dialogue tail (not just a toast), and scope query-error frames by cwd/sessionId/instanceKey so multi-workspace errors no longer leak across views.

## 1.9.9

### Patch Changes

- 67ceb5b: feat(chat): typing `/` opens a grouped skill menu (personal / built-in). Picking a skill inserts `/name ` into the composer for argument entry instead of sending. Data comes from the SDK's supportedCommands() (broadcast as an sdk-skills frame with reconnect replay), falling back to /api/skills in PTY mode, before first init, or on failure.

## 1.9.8

### Patch Changes

- 2847027: fix(server): **权限自动审批覆盖目录外 Read/Glob/Grep** — 新增 `PermissionRequest` hook 处理越过启动目录的读取/ glob / grep 权限提示。`perm-bridge` 对目录内 `Read`/`Glob`/`Grep` 直接放行，目录外不再强行 allow（避免被 Claude Code ask 规则覆盖），改由新注册的 `PermissionRequest` hook（`perm-request-bridge.js`）在弹窗前查询当前项目 `autoApproveSeconds`，开启自动审批时静默返回 `allow` + `updatedPermissions.addDirectories` 会话级目录信任；未开启时正常弹窗。SDK 模式对齐返回 `allow` + `addDirectories`。PTY 模式 `ExitPlanMode` 保持静默放行，避免与既有计划审批卡片冲突。Coverage: `perm-bridge.test.js`, `perm-request-bridge.test.js`, `branch-routes-ask-perm.test.js`, `ensure-hooks.test.js`, `sdk-manager-query.test.js`.

## 1.9.7

### Patch Changes

- d906edb: feat(web): **会话区顶部条磨砂玻璃化** — 角色过滤条（RoleFilterBar）与任务清单条（TaskProgressHud）背景改为 `var(--bg-glass)` + `backdrop-filter: blur(20px) saturate(180%)`（对齐「新建工作区」弹窗毛玻璃）；RoleFilterBar 改为 `position: absolute` 浮在消息列表上方，消息滚动区（普通 `.container` 与 Virtuoso）向上延伸铺垫在其下方、bar 出现时按 41px 等高 `padding-top` 补偿首行可见性；role chip 加实体 `var(--bg-surface)` 底色避免毛玻璃上发虚。
- d906edb: feat(web): 「当前在用 Skill」按作用域分行展示 — 血条弹层中的 skill chip 列表从单条合并行拆分为「全局 Skill」/「项目级 Skill」/「插件 Skill」三个带标签的分组（数据来自 `/api/skills` 的 `source` 字段）。历史 system-reminder 回退路径（fsSkills 未加载完成时）保持原有单条合并行。新增 `groupActiveSkillsByScope()` 纯函数分桶，`mergeActiveSkills()` 返回值保留 `source` 字段。新增 i18n keys `ui.skillScopeRow.global/project/plugin`（×18 locales）。Coverage: `skill-display-name.test.js`, `new-ui-i18n.test.js`.

## 1.9.6

### Patch Changes

- 4991ba7: Fix WS-mux cold-load queue overflow that left the dialogue blank after refresh: disable perMessageDeflate (its zlib queue inflated `ws.bufferedAmount` and tripped the backpressure gate, queueing pings until the 8MB cap killed the socket), and raise the mux queue safety net from 8MB to 32MB. Includes temporary `[ws.mux.diag]` console probes in the web transport for field verification — they will be removed once the fix is confirmed.
- a84385b: Fix SDK multi-workspace tabs so each session can be closed independently, and route same-name workspace file reads and actions by stable instance identity.

## 1.9.5

### Patch Changes

- 5c28d4c: feat(sse): **多工作区并发改为「每工作区一条常驻独立 SSE 通道」** — 原「一条连接按查看作用域撕了重建」在多工作区并发下让 spinner/streaming/任务清单/血条/打字机等「特殊状态」跨工作区纠缠。服务端：streaming/turn 状态由进程级单例改为按 scope 键控的 Map（bound 归一化为 `''` 哨兵），`turn_end`/`task_update`/`stream-progress`/`session_pin`/`workflow_update` 全部按 scope 路由（hook 负载统一经 sid→cwd→bound 解析器定 scope；stream chunk 的 project 过滤原是投射错误的死代码，本次顺带真正生效——这是唯一的非等价点）。前端：AppBase 的单 EventSource 换成 `createChannelManager`——每作用域（bound/project/project+instance/sid）一条常驻通道（上限 3 条规避 HTTP/1.1 连接上限），渲染视图只从「渲染中通道」的独立 vm 取数，切回暖通道瞬时渲染零网络零遮罩。单工作区下只剩一条通道、一个状态桶，行为与旧版等价。
- 2dbe5cd: feat(web): 汉堡菜单「钉住」持久化从 localStorage(`ccv_pinnedMenuKeys`,JSON 字符串)迁移到 preferences.json 的 `pinnedMenuKeys`(真数组,顺序=钉住先后),跨浏览器/设备一致,并随「项目独立配置」fork 到项目作用域(跟随默认,服务端零改动)。首启一次性迁移:preferences 缺该键而 legacy localStorage 有值 → 写回并清理旧键;服务端已持有权威数组时直接清理遗留旧键(防死数据复活)。初值不用 legacy 乐观种子、恒从空开始等权威水合(pins 晚一个 RTT 出现),杜绝陈旧种子覆盖他端 pin;水合窗口内用户已 toggle 时,迟到的初始 GET 不回退其操作(`_pinnedTouched` 闩锁 + `_prefsHydrated` 门控,用户 POST 落盘后才开闸;该 POST 对服务端当前值为整数组 LWW 覆盖,窗口仅一个 RTT,为已接受的取舍),全部写回经 `_persistQueue` promise 链串行化(乱序会丢 pin)且链自愈;GET 失败按 logDir stamp 判别、保留现状不清旧键。日志模式(isLocalLog)统一走 preferences,不再保留 localStorage 双轨。Coverage: `pinned-menu.test.js`, `pinned-menu-prefs-migration.test.js`.
- db2ada0: feat(sse): **对话实时通道改为「单条 WebSocket 多路复用」，SSE 自动降级兜底** — 每作用域（bound/project/project+instance/sid）原本各占一条常驻 SSE 连接，受浏览器 HTTP/1.1 每域约 6 连接上限挤压。现把对话通道迁到一条共享 `/ws/mux` WebSocket：每条逻辑流按 `streamId` 复用同一连接（open/close/open-ack/frame/error/close 帧，qs 原始 query 直通、per-stream seq 游标不回退、25s 应用层心跳），HTTP 连接压力自此解除（应用层通道上限 maxChannels=3 暂不变，抬上限留待后续）。SSE 路径完整保留为兜底：握手失败/无 `/ws/mux` 路由（旧服务端）/运行中断线预算耗尽时，按能力探测自动回落——握手/能力失败回落同一 URL 的原生 EventSource（携带 since/cc 游标）；运行中断线先按预算重连 WS，耗尽则交还通道管理器走心跳路径用新游标重建（可能再选回 WS）。用户无感知、数据不丢；瞬时抖动只触发重连而非永久降级，能力缺失才页级回落（不落盘、刷新重探）。服务端发射面经 sink 抽象泛化（WS 逻辑流伪装成 SSE res 入 `clients`，广播/过滤/直写点零改动），`serveEventStream` 抽为 SSE/WS 共享的唯一播出实现，单工作区下两者帧载荷逐字节一致（等价性测试钉死）。WS 握手开启 `perMessageDeflate`（ws 内建 zlib，无新依赖），补上 mux 通道相对 SSE brotli 的压缩差距（实测可追回大部分字节放大）。顺带修复：桌面端增量 URL 同连重放时的视口截断（`_onLoadEnd` 合并条件放宽为「基线非空即合并」，合并按 timestamp|url 幂等）。Coverage: `ws-mux.test.js`, `ws-mux-equivalence.test.js`, `ws-mux-channel.test.js` + 既有 SSE/通道回归网。

## 1.9.4

### Patch Changes

- 7f7f78e: feat(web): 新建工作区目录树「启动」一步直启，不再先入历史列表再让用户二次点击。`/launch` 服务端内部本已 `registerWorkspace`(等价于 add),历史列表照常刷新;目录树选中的条目按 path 复用列表行的 `logCount` 启发式(>0 → 注入 `-c` 续接历史会话),未在列表的视为新工作区不带 `-c`。
- 8335b0a: feat(ui): **小终端(scratch)按工作区分组、跟随视图切换** — scratch 多 tab shell 改为「每个查看中的工作区独立 tab 组」:切走隐藏旧组、切回原样恢复(服务端 PTY 保活,画面经既有 outputBuffer replay 重建);shell 启动目录跟随当前查看的工作区(WS 握手带 `?project=&instance=`,服务端经 `resolveViewRoot` 解析真实根目录并 realpath 归一);不可解析/歧义/超配额的工作区走 toast fatal 帧告知前端停重连(不再静默 destroy 后 2s 无限重试),配额满时该 tab 需切换工作区或关闭其他 tab 释放后恢复;服务端 scratch PTY 注册表改 `(id, cwd)` 复合键隔离、配额由全局 16 改每工作区 16/全局 64,`onExit` 尾调 `maybeReap` 防空条目占配额并加身份校验(kill+快重生窗口内旧退出事件不删新存活条目);tab 列表/激活项 localStorage 迁移为按工作区键(`cc-viewer-scratch-tabs:<project>`,同名双实例按 `project\x00instance` 区分);启动 pending 桶用独立键,其 tab 在首个工作区解析前**不连接不 spawn**(杜绝每次刷新遗留 bound-root 孤儿 shell),首个工作区解析时按 named>legacy>pending 三来源 merge(命名组恒赢,旧全局键在同一 merge 点一次性认领不漂移);SDK scratchOnly 分支与 Mobile/iPad 补上 viewProject/viewInstance 穿透(与桌面 `_boundInstance` 口径一致);关闭某工作区/实例(`POST /api/live-processes/close`)时连带 `killScratchForCwd` 回收其衍生 scratch 终端(裸 cwd + realpath 双候选,已删目录经 realpath(parent) 兜底;同 cwd 双实例共享桶在仍有存活实例时不回收;spawn 在飞行窗口被回收时守卫不挂孤儿),杜绝切走后残留的孤儿 shell。Coverage: `scratch-tabs-storage.test.js`, `scratch-workspace-switch.test.js`, `scratch-pty-manager-gap.test.js`, `server-cli-mode.test.js`, `live-processes-close.test.js`, `quick-settings-i18n.test.js`.
- c05d409: feat(sdk): 新增「Context 用量」面板 — 常驻 query 接通 `getContextUsage` 控制请求:回合结束及 compact 后自动拉取并广播 `sdk-context-usage`(WS 重连回放快照、切会话广播清帧),新增 `GET /api/sdk-context-usage` 按需拉取;请求详情面板新增 SDK-only「Context 用量」标签页,按类别构成条(含 auto-compact 阈值刻度)/上下文网格/记忆文件/MCP 工具/系统提示分节/子代理/技能/消息明细全字段渲染(18 语言)。control 失败仅 `reportSwallowed`,不打扰 UI。Coverage: `sdk-manager-query.test.js`, `sdk-context-route.test.js`, `context-usage-view.test.js`, `context-i18n.test.js`.
- 801d5fe: feat(sdk): SDK 模式补齐两块控制面 — ① 接通 `mcpServerStatus()`:新增 `GET /api/sdk-mcp-server-status` 按需拉取(身份守卫防代际串扰 + 10s 超时防楔 + 数组守卫反转——空数组 `[]` 是合法"无 MCP 服务器"结果而非失败),详情面板新增 SDK-only「MCP 状态」标签页按 server 列出连接状态徽标/版本/工具数/failed 错误文本(MCP 状态不与回合相关,故走按需拉取+WS 重连回放+切会话清帧,不挂 turn-end 触发器);② `sdkModel` 死状态接通渲染:SDK 启动模型提升到 AppBase,在 AppHeader 代理热切换 chip 槽位作**回退**展示(热切换优先——仅当代理 chip 不渲染的官方 Default 场景才露头,只读不可点击,样式独立于 proxyProfileTag 以免被其源契约测试误捕)。另同步 17 个翻译版 README 的 SDK 段(`ccv -SDK`→`--sdk`、"no terminal panel"→承认 Header scratch 终端)。Coverage: `sdk-manager-query.test.js`, `sdk-mcp-status-route.test.js`, `mcp-status-view.test.js`, `sdk-mcp-status-tab.test.js`, `mcp-status-i18n.test.js`, `sdk-model-chip.test.js`, `sdk-model-wiring.test.js`, `new-ui-i18n.test.js`. resume 切会话时清空 `sdkModel` 防陈旧,并删除 ChatView 冗余的 `state.sdkModel`(AppBase 单一事实源)。
  
  fix(web): **修复两个 SDK 面板的无限拉取环** — `SdkMcpStatusTab` 与其克隆母版 `SdkContextUsageTab` 此前用 `useState+useCallback([detail,status])` 驱动面板状态:每次成功拉取返回新 ts → 新 detail 对象 → dispatch/load 身份变更 → 挂载 effect 重跑 → 再次 load(),在真 react@18.3.1 下以 ~1 请求/RTT 无限自旋(且服务端 `fetchMcpStatus`/`fetchContextUsage` 每轮向所有 WS 客户端广播,跨客户端放大)。改为 `useReducer`(dispatch 身份恒定),effect 仅在 `ws` 变化时跑一次;新增 `sdk-panel-stable-dispatch.test.js` 源契约防回归。
- c05d409: fix(sdk): 三处健壮性/文案修正 — ① `_runWaterfallHook` 的 plan/ask/perm 三处静默 `catch {}` 改 `reportSwallowed('sdk-manager.waterfall.{plan|ask|perm}')`(对齐 CLAUDE.md 吞错规约);② `_messageQueue` 加 `MAX_QUEUE_ITEMS=50` 上限(chat-queue.js MAX_ITEMS / im-bridge-core MAX_QUEUE parity),超限只发 `queue-rejected{reason:'full'}` 不再发 `queue-state`,前端 `queueFull` toast 从死监听接通;③ README `ccv -SDK` 笔误改 `ccv --sdk`,"no terminal panel" 改为承认 Header 的 scratch 多 tab 终端存在(与 SDK 会话无关)。Coverage: `sdk-manager-query.test.js`(队列上限用例).
- 74fdb11: feat(sdk): **SDK 模式改为「每工作区一个独立常驻会话」(按 cwd 多会话)** — 对齐 PTY:启动/新建工作区即在该 cwd 注册一个独立 SDK 会话并常驻,header 项目区(`/api/live-processes`)把每个 SDK 会话以 `kind:'main'` 真实条目列出(可切换、不可 × 关)。sdk-manager 由单例重构为 `Map<cwd, Session>` 工厂闭包注册表;`_activeKey` 选定当前会话;切 tab/发消息/中断/队列按 cwd(或 sanitized 项目名)anchor 寻址,**切走不拆旧会话**(后台工作区持续运行),切回懒重建并 resume 其 sessionId。每会话子进程注入 `x-ccv-project-dir: <cwd>`(对齐 pty-manager),transcript 按 cwd 正确分流不串写;cwd 标记的 WS 帧只推给正在看该工作区的连接,重连 replay 同滤。SDK 模式 launch 不再 `ensurePtyForCwd` 起幽灵 PTY;launch 注册新会话用 cli.js 注册的进程级 launch 配置模板(`setSdkLaunchConfig`),新工作区会话才有代理 env/transcript 分流;initSdkSession 回调只在显式传入时覆盖(不再误清整进程广播)。workspacesStop 一并 `stopSession()` 回收全部 SDK 会话。修复了「SDK 模式 header [+] 首次新建工作区后项目名区域塌缩只剩新项目」。Coverage: `sdk-session-registry.test.js` + 既有 sdk-manager 系列。
- 742d5be: fix(ui): 对话面板 loading 在本地工具执行期间不再误熄。原信号是「单个 API 请求的发出/返回」,粒度为每次 API 调用 —— 两次调用间隙跑本地工具(Bash/Edit 等)时 spinner 熄灭,看起来像任务已结束。新增回合级状态:PTY 模式由 UserPromptSubmit hook 亮起、Stop hook 原始 POST 到达即灭(不再等 10s 语音防抖)、停止按钮/终端 Esc(嗅探「Request interrupted」条目)主动灭;SDK 模式转发 CLI 原生 session_state_changed(idle/running/requires_action,注入 CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1 解锁),并以 push→running、result→idle、中断/会话死亡→idle 为全版本兜底;帧带 cwd 按工作区路由、前端按当前查看会话过滤,多工作区互不串扰。spinner 灭灯改为「回合级信号把关 2s 防抖」,亮灯时机不变;hook 缺失时精确退化为旧行为;另有 30s 双无(无 API 活动且无回合级信号)自调度陈旧兜底防卡死。行为变化:工具执行间隙按 Enter 现在走入队而非立即发送。Coverage: `turn-active.test.js`, `sdk-session-state.test.js`, `cli-sdk-session-state-env.test.js`, `turn-active-gating.test.js`, `sse-connection-gen.test.js`。

## 1.9.3

### Patch Changes

- d6cab48: fix(server): **新建工作区（claude 已启动、尚未发出首个请求）点击其标签不再误报「切换超时」并串流绑定项目对话** — `/events?project=<p>&instance=<i>` 无会话目录时钉死空冷源（`load_start{total:0,empty:true}` → `load_end`）：legacy 与 v3 wire（`_v3Src`）两处回退一律钉空串，实例存活与否都不再回退到绑定项目当前会话；空视图跳过全局 `context-window.json` 兜底。实例存活 → 不发 `sid-not-found`，视图停留新工作区空态，per-project live feed 在其首个会话目录出现时从 byte 0 实时补上；实例已死 → 维持 `sid-not-found` → 前端 toast + detach。`empty:true` 信号让客户端失效该 scope 的视图缓存快照（修复"增量恢复已删会话"残留）。前端 `sid-not-found` 按 payload `reason` 显示新键 `ui.resume.noSession`（18 语言）取代误导性的「切换超时」。Coverage: `events-instance-live-empty.test.js`, `sid-not-found-live-empty.test.js`.
- d6cab48: fix(server): **SDK 模式审批超时后弹窗自动关闭** — 此前 `_waitForApproval` 超时静默 deny，各端 ask/plan/perm 弹窗永挂；现超时统一广播 dismiss（ask→`sdk-ask-timeout`、plan→`sdk-plan-resolved{reason:'timeout'}`、perm→`perm-hook-timeout`，前端 handler 均已就绪），并接通 canUseTool 的 `options.signal`（CLI 侧 abort 时同路 dismiss + deny）。Coverage: `branch-lib-sdk-manager.test.js`.
- d6cab48: fix(server): **SDK 模式改为常驻 streaming-input 进程** — 每回合 spawn 新子进程 + resume 的旧模型废弃，改为一次构造 `query({prompt: 输入队列})` 长驻、回合边界向流内推一条消息：Stop 从杀进程升级为真 `interrupt()`（会话与进程都保留），解锁 SDK 流式输入模式的完整控制面；观测面（proxy/v2/SSE）与 turn_end 链路不变。死亡重建惰性化（下一条消息以 `options.resume` 续接），中断回合的迟到 result 经墓碑机制不错位 settle 后续回合。Coverage: `sdk-manager-query.test.js`, `sdk-manager-extra.test.js`, `branch-lib-sdk-manager.test.js`.
- d6cab48: fix(server): **SDK 模式支持会话中途切换（历史会话 resume 不再是死控件）** — `POST /api/resume-session` 新增 SDK 分支：不再硬依赖存活 PTY，经 `sdk-manager.switchToSession` 拆除旧常驻 query、切换 `_sessionId`，下一条消息以 `options.resume=<目标会话>` 惰性重建；回合在途返回 409 busy，SDK 不可用返回 409 unavailable，前端链路零改动复用。Coverage: `resume-route.test.js`.
- d6cab48: feat(server): **SDK 模式接通后台任务消息广播** — `_processMessage` 新增 `task_started/task_progress/task_notification/task_updated` 四类 system subtype 分支，无损透传（snake→camel）为 terminal WS 的 `{type:'sdk-task', ...}` 帧；`task_updated.patch` 保持 merge 增量语义留给客户端、`skip_transcript` 原样转发、纯转发不触碰回合结算（`_queryBusy`/`_pendingTurns` 不变）。说明：所接 4 类是 SDK 公开契约（sdk.d.ts SDKMessage union）；SDK 另有 @internal 的 `task_summary`/`post_turn_summary` 两类 system subtype，本轮已知且暂弃，待真机观察是否含可透传信号。本轮仅 server 打通通道（无 server 端任务表 → 不做 WS 重连回放，断连窗口错过的 delta 不可恢复；接受易失 vs 建有界 last-state map 留待 UI 阶段决策）。UI 落点待真机观察后定。Coverage: `sdk-manager-query.test.js`.

## 1.9.2

### Patch Changes

- 649f853: fix(multi-project): **删到只剩一个项目时「当前项目」不再停留在被删项目上** — 此前关掉绑定（当前）项目只杀 PTY、不改服务端绑定，删到 <2 个 tab 回落标签形态时标签显示的是刚被删的项目、存活项目残留在 chips。现 `POST /api/live-processes/close` 检测到关的是绑定项目且有幸存者时，把服务端绑定重绑到幸存者（`initForWorkspace` + `CCV_PROJECT_DIR` + 重启 live feed），并广播 `workspace_started(rebound:true, reboundFrom)`；同 cwd 仍有存活实例时跳过重绑以免误清其会话绑定，**同名（跨目录）存活时降级为只搬 `CCV_PROJECT_DIR` 的 dir-only 重绑且不广播**（项目名不变、各端 SSE 作用域本就正确，广播只会白白重置同名视图）。客户端只在自身视图属于被关项目域时才重置并重连（`reboundFrom` 门控，`utils/reboundScope.js`）——**正在看第三个项目的 tab 不再被强拆视图**。反转了 Header 交互边界重构（3099a750）确立的「关绑定项目不动视图」契约。Coverage: `live-processes-close.test.js`, `live-processes-refresh.test.js`, `resume-sessions-map.test.js`, `rebound-scope.test.js`.
- 649f853: fix(web): **Git 变更面板刷新后保持开关状态** — 与文件浏览器同套 localStorage 持久化(`ccv_gitChangesOpen`,桌面 + iPad pad 模式默认关);互斥关闭(点文件浏览器/搜索图标)也落盘,刷新后不再出现双面板同开。Coverage: `git-changes-open-persist.test.js`.
- 649f853: fix(web): **移除对话侧栏残留的虚线分隔符和"返回当前会话"chip** — chip 与 Header 项目 tab 点击 detach 重复，虚线在 chip 不渲染时成为孤立元素。
  
  fix(web): **星标快捷菜单顺序调整** — 「历史会话」行移到「Plan 自动审批」之后（新顺序：权限自动审批 → Plan 自动审批 → 历史会话 → AgentTeam）。
- 649f853: perf(server): **新建工作区弹窗打开提速 ~10x** + 样式/UX 调整 — `GET /api/workspaces` 重构:先排序后富化、支持 `?limit=`、复用 stats-worker 磁盘缓存、同步 fs 改异步;前端表格默认只显 5 行 + 末尾「查看更多」`<tr>` 展开;弹窗内容区灰底去除,表格与弹窗底色一致。Coverage: `workspace-registry-limit.test.js`, `workspace-list-modal.test.js`, `new-ui-i18n.test.js`.
- 649f853: feat(web): **新建工作区弹窗加「什么是工作区」帮助入口** — 副标题末尾 `(?)` 图标点击弹出说明窗（Markdown 渲染），覆盖工作区定义、按文件夹工作的安全/上下文收益、Git 项目建议（非必选）及日志清理提示；图标样式抽进 `sharedChrome.module.css`（`.helpIconBtn`）供其他标签行复用。
  
  feat(web): **新建工作区弹窗毛玻璃背景** — antd Modal 与 Electron 浮层卡片统一改 `var(--bg-glass)` + `backdrop-filter: blur(20px) saturate(180%)`，遮罩从 `rgba(0,0,0,.45)` 降到 `.18` 让 blur 真正透出后方内容；标题栏强制 transparent，box-shadow 改浅+1px inset 高光避免发灰。

## 1.8.21

### Patch Changes

- 36592e8: fix(web): **关闭项目 tab 后立即刷新 live 列表** — 新增 `liveProcessRefreshToken` 贯穿 AppBase→AppHeader→HeaderProjectSwitcher，close 成功后自增触发一次即时 `/api/live-processes` 重取，最后一个 tab 关闭后 Header 立即回落「当前项目:X」单会话形态，不再等 5s 轮询兜底（轮询保留为 backstop）。Coverage: `live-processes-refresh.test.js`.
- 3099a75: fix(web): **修复多项目切换 SSE 跨项目串扰 + 新增 per-project 视图缓存实现瞬时切回** — ①串扰修复（双根因）：(a) `initSSE()` 过去不关闭旧 EventSource 就覆盖引用，旧连接保持服务端项目作用域继续收 live feed，handler 绑在同一组件上把旧项目 entry 写进新项目正在渲染的共享 state——现 `initSSE` 顶部统一 `close()` 旧连接，并给每次连接配 `_sseGen` 代际守卫（全部 27 个 SSE listener 首行 stale 即丢），迟到旧帧一律失效；(b) `stream-progress`/`streaming_status` 服务端广播此前不过滤项目（payload 无项目标识）——现 `stream-progress` payload 带源项目并经 `filterClientsByViewProject` 只发 viewing 该项目的客户端（前端 stream-progress handler 同步加项目守卫），`streaming_status` 只发 viewing 绑定项目的客户端。②视图缓存（慢切换修复）：新增 `utils/viewStateCache.js`（per-project 内存快照，FIFO 8 个、尾部窗口截断、纯逻辑可测），`handleActivateChip` 切走前快照当前视图；`initSSE` 的 wantProject 分支命中缓存时先 `setState` cached 立即上屏（无遮罩、立即清切换遮罩），改走 `?project=<p>&since=<lastTs>&cc=<n>` 增量恢复，`load_end` 增量合并分支从 mobile-only 放宽为「mobile 或视图缓存」；服务端 `events.js` 的 `useIncremental` 守卫移除 projectMatch 条件（保留 cc>0 + 日期校验），foreign `?project=`+`since` 不再强制全量冷加载。③配套：`turn_end` 跨项目仅提示音，注释标记后续项（per-project streaming state / taskStore per-project 化 / 滚动位置恢复不在本期）。Coverage: `view-state-cache.test.js`, `sse-connection-gen.test.js`, `view-cache-restore.test.js`, `stream-chunk-scope.test.js`, `events-incremental-project.test.js`.
- 3099a75: fix(web): **修复多项目切换后对话区/文件树/Git 等归属错乱 + 全部只读视图跟随 viewedProject** — ①对话区主因修复：点「绑定项目 tab」走 handleDetachView 时此前只清 attachedSid/viewedProject/pin，不清 requests/mainAgentSessions/v2Rows 且不置遮罩，并行项目的 committed 对话残留在绑定视图（冷加载为空时永久残留）——现 handleDetachView 对称 handleActivateChip：清全部对话 state + 置 resumeSwitch 遮罩 + 丢未冲刷 live 缓冲；`_runSseColdIngest` 非增量空提交分支补 `requests:[]/mainAgentSessions:[]`（增量空不清，防重连误清）。②同类只读视图跟随 viewedProject：新增 `lib/view-root.js`（`resolveViewRoot`：无 ?project= → 绑定项目（逐字节兼容）；有则经 workspace-registry + pty-manager live 解析项目名→真实根，撞名 400 不静默选错），`files-fs`（/api/files、/api/files-exists、/api/resolve-path）、`files-content`（/api/file-content GET、/api/file-raw、/api/download-file、/api/project-memory、/api/claude-md）、`git`（repos/status/diff/log-unpushed，resolveRepoCwd 加可选 baseDir）、`skills`（list）、`expert`（GET system-text/model-prompts/system-prompt-status）、`search`（/api/search）、`project-meta`/`proxy-stats`、`resume-sessions` 全部支持 ?project=；前端统一 `viewProject = viewedProject || projectName` 经 App/Mobile 传给 AppHeader（skills/memory/claudeMd/project-stats loader + componentDidUpdate 失效守卫 + SCU）、ChatView（git 重检测/expanded-paths key/md-path key/GitChanges/SearchPanel/FileContentView/GitDiffView prop）、FileExplorer/MobileFileExplorer/FileContentView/GitChanges/GitDiffView/MobileGitDiff/SearchPanel/ProxyStatsDashboard。**写操作（rename/move/delete/git-restore/search-replace/skills toggle/delete/file-content POST/expert POST/session-pin/Settings 项目作用域/Auth/logViewProject/Electron IPC）一律保持绑定项目，不加 ?project=**。③配套：handler 同步性保留（`_viewRootOrReply` 同步化，防既有的「同步调 handler 立即断言」测试与 dispatcher 约定被破坏）；projectMemory/claudeMd 的 searchParams-throw 防御 catch 覆盖 view-root 解析阶段。④review 收口：shell PTY（ptyKind:'shell'）不再被 `/api/live-processes` 当 main 项目 tab（防 scratch/$EDITOR shell 触发 tab 条形态）；图片预览（ImageViewer）/移动端文件详情/FileBrowserModal 穿 `project`；expert 状态 chip + SystemTextModal 的 GET 跟随 viewedProject（POST 保持绑定）；`/api/resolve-path` 保持 bound 不接 ?project=（防 foreign 绝对路径回显）；`/api/project-stats`、`/api/proxy-stats` 的 ?project= 改为经 resolveViewRoot 注册/live 校验（防 LOG_DIR 存在性 oracle）；`_viewRootOrReply` 三份拷贝收敛为 `lib/view-root.js` 的共享 `viewRootOrReply`。Coverage: `detach-view-reset.test.js`, `view-root.test.js`, `view-routes-project.test.js`, `view-routes-project-r4.test.js`, `streaming-status-scope.test.js`.
- 3099a75: feat(web): **live 项目 ≥2 时 Header 切换为 Electron 风格等宽项目 tab 条** — ①多项目形态：Header 的「当前项目:X」标签+并行 chips 在 live 项目（主 PTY 存活）≥2 时整体替换为等宽 tab 条——每个 live 项目（含当前项目）一个 tab（状态点+项目名，点击纯视图切换、不起/不杀进程，激活 tab 内嵌主色描边高亮），当前项目 tab 保留 hover 最近 5 条会话下拉，末位 [+] 新建工作区不变；回落到 <2 个自动恢复「当前项目:X」原形态（单项目交互零变化）；判定复用 `/api/live-processes` 5s 轮询（新增纯函数 `deriveProjectTabs`），Electron tab（window.tabBridge）下不渲染。②tab × 关闭：仅激活 tab 显示 ×（Electron 同规则），Popconfirm 确认后经新增的 `POST /api/live-processes/close`（双重门禁：admin（loopback 或已鉴权远程）+ 新增共享 `lib/same-origin.js` 同源浏览器守卫，防跨站页面借用户浏览器杀进程；403/404 明确区分）杀掉该项目主 PTY——pty-manager 新增 `killPtyFor`（`attachPtyFor` 同款项目解析 + 保留 record 供重启复活；若杀的是当前终端锚点则自动重锚到另一存活 record）。前端 `closeProjectPty` 上报 forbidden/失败；关掉正在查看的项目时自动切换到存活项目（优先绑定项目），被查看项目 PTY 自然死亡/被他端关闭时经 `onLiveProjectsChange` 兜底自动 detach 回绑定项目（防 SSE 视图悬空）。关掉绑定项目只杀进程、不改服务端项目绑定（chat 保留最后状态，可经 [+] 重启）。Coverage: `live-processes-close.test.js`, `resume-sessions-map.test.js`, `new-ui-i18n.test.js`.
- 3099a75: feat(server): **PTY Map 改按 instanceKey 键控，同一 cwd 可起多个并发进程** — 原以 cwd 为 Map key，同 cwd 再 spawn 会顶掉旧 record（旧进程还在跑但 server 失去管理句柄）。现 spawn 时 mint 独立 instanceKey 作 key、cwd 降为 record 字段（`_resolveKey`/`listLivePtys` 改读 record.cwd）；同 cwd 不再互顶、各自存活。自愈重试（-c/thinking-display/system-prompt）经内部 `_respawnInto` 复用同 record 同 key（不 mint 新 key，避免 sidToKey 悬空断 chat 路由）；spawn 注入 `x-ccv-instance` header，interceptor 提取为 `_ccvInstance` 并在转发前剥离，v2-writer 解析出 sid 后经新增的 `setPtySessionIdForInstance` 按 instanceKey 精确反挂（同 cwd 双进程可区分），缺 header 退回旧 basename 路由兼容。launch 路由改接新增的 `ensurePtyForCwd`：同 cwd 已有 live claude 则 attach 复用而非新建（防重复进程泄漏）。Coverage: `pty-manager-instance.test.js`, `interceptor-instance-header.test.js`, `pty-manager.test.js`.
- 3099a75: feat(web): **同一 cwd 的并行 claude 实例各自成 tab、各自看独立终端与对话** — 多实例视图层实例化：①服务端会话目录 meta.json 落 `instance`（写侧 `entry._ccvInstance` → `_session`，first-write-wins、零存量迁移），`latestMainSession` 支持按 instance 过滤，live-feed cursor 从目录 meta 读 instance 并按 viewer 的 `_ccvViewInstance` 分流（无 instance 的 viewer/会话保持全量、字节兼容）；②`/events` 接受 `?instance=` 戳 `res._ccvViewInstance`、冷加载按实例取各自最新会话；③PTY 定向 `_resolveKey`/`_resolveKeyByAnchor`/`attachPtyFor`/`killPtyFor`/`writeToPtyFor` 支持 instanceKey 精确命中（锚优先 instanceKey > sid > project），`/api/live-processes` 响应带 instanceKey、attach/close body 收 instanceKey，WS `?instance=`/`attach` 按实例路由；④前端 `viewedProject` 旁新增 `viewedInstance` 状态贯穿：tab/chip 按 instanceKey 区分（同 cwd 双实例各自成 tab、React key 唯一）、`_snapshotCurrentView` 缓存键带实例（防互恢对方 transcript）、initSSE `?instance=`、attach/close/发问锚带 instanceKey、handleLiveProjectsChange 按实例匹配（防同 cwd twin 误 detach）。Coverage: `pty-manager-instance.test.js`, `resume-sessions-map.test.js`, `terminal-anchor.test.js`, `view-cache-restore.test.js`, `view-switch-sse-scope.test.js`, `v2-session-select.test.js`, `v2-live-feed-instance.test.js`, `interceptor-instance-header.test.js`.
- 3099a75: refactor(chat): **Header 交互边界重构：并行项目 chips / 当前项目 resume 下拉 / [+] 新建项目** — ①Header 只呈现并行项目：chips 收窄为仅存活主 PTY（裸项目名），删除 resume 子进程 chip；点击 chip 纯视图切换（不起新进程、不杀旧进程）——服务端新增「项目视图解析层」（live feed 改 per-project、`/events?project=<p>` 跨项目冷加载 + 按 viewed 项目过滤 live 广播、writer 活动按项目路由 feed，纯逻辑抽到 `lib/v2/view-router.js`），前端经 `viewedProject` state + `?project=` 重连。②resume 收窄为当前项目维度：hover 当前项目标签下拉仅列该项目最近 5 条会话（服务端 `listResumeSessions` 收窄为单项目、删跨项目聚合/loaded/mainPtyAlive/cwd 回填），无项目分组；点会话=纯视图切换（attachedSid + `?sid=` 冷加载，删 `POST /api/resume-session` 与独立 scratch 子进程模型、跨项目接管、`_resumeTakeover` 锁）。③删除项目改名（alias）功能（ProjectAliasEditor/useProjectAlias/projectAlias 及其 i18n/测试），原位置改为 [+] 按钮：独立于当前项目名旁的虚线 [+] 钮（与历史会话下拉分离、hover 提示「新建工作区」），弹「新建工作区」选择器（复用共享 WorkspaceList/DirBrowser，与 Electron 一致）launch 新起并行项目 + 视图切换，当前 PTY 后台存活。④删除跨进程注册表（live-process-registry）与 `workspaces/activate`、`sdk-manager.resumeSession`、`getPtyStateFor`/`getActivePtyId`。⑤并发启动修复（合并自 fixup）：pty-manager 新增幂等 `attachPtyFor({cwd|project})` 附着切换（`/ws/terminal` 握手 `?project=` + `attach` 消息回 `attached`+快照；`POST /api/live-processes/attach`；前端 chip 点击/launch 完成/`load_end` 三处 `attachMainPty()` 对齐，TerminalWsProvider 带 `viewedProject`、TerminalPanel 收 `attached` 重置写队列）——修复"chip 纯视图切换后终端钉死在最后 spawn 项目"；cli.js 恢复 `setWorkspaceClaudeArgs/Path` 回填 + `spawnClaude` 兜底优先 `CCV_CLAUDE_EXECUTABLE`（存在性校验，dangling 再落 `resolveNativePath()`）——修复"受管机器上 launch 新项目解析到被 SIGKILL 的 npm 版 claude 秒死只剩裸 shell"。⑥配套修复：并行视图/附着时 pin 不写进绑定项目 pin 文件（`_maintainPinState` persist 分支补 `_viewAttached()`/`viewedProject` 门控，防跨项目串写）；`?sid=` 解析失败（会话目录被 /clear 剪枝/quota 清理）服务端显式发 `sid-not-found` 事件、前端 toast+自动 detach，不再静默回退到 live 会话；并行视图/附着视图可经「返回当前会话」chip 退出（detach 一并清 `viewedProject`+`attachedSid`）；Electron 聊天 tab 隐藏 [+] 死控件、chips 恒空故禁用其轮询；`migrate_prompt` 改按被查看项目计算。Coverage: `resume-sessions.test.js`, `resume-route.test.js`, `resume-sessions-map.test.js`, `scratch-pty-manager.test.js`, `pty-manager.test.js`, `api-workspaces.test.js`, `branch-routes-workspaces.test.js`, `view-router.test.js`, `new-ui-i18n.test.js`.
- 36592e8: feat(chat): **「历史会话」迁入四芒星快捷菜单并改为真 /resume 切换（含并行项目支持）** — ①历史会话列表从 Header 两处 hover 下拉（单会话标签 + 多 tab 当前项目 tab）迁入星号快捷菜单，置于「权限自动审批」与「Plan 自动审批」之间（QuickAutoApproveRows 新增 `middle` 注入槽，新增 `ResumeSessionsRow` 复用 `ResumeSessionsList` 级联 flyout）；Header 单会话形态保留纯「当前项目:X」标签，两处 hover 下拉与 `onResumeSession/attachedSid/isStreaming` 的 Header 传递/SCU 白名单一并清理。②列表跟随 viewed 项目：`ResumeSessionsList` 新增 `project` prop，带 `?project=` 重取（`project` 入 effect 依赖），Mobile 端同步。③点会话弹 `Modal.confirm` 二次确认（居中，i18n `ui.resume.confirmTitle/confirmContent{{name}}/confirmOk`），确认后做**真切换**（对齐 Claude Code `/resume`）：新增 `POST /api/resume-session`（admin+同源双门禁、uuid 形状校验、多实例缺 instanceKey 时 409 ambiguous、目标非存活 claude 时 404、TUI 忙 409 busy），经 `chat-queue.injectResumeCommand`（复用 `_safeToInject`/`_pollUntilSafe` 安全注入，`_injecting||_pollTimer` 槽位防护不与队列 drain 互踩）向目标 PTY 注入 `/resume <uuid>`，进程内就地切入该会话，后续消息继续它；成功后 `chatQueue.clear()` 防旧会话排队消息泄入。④writer 重绑：`pty-manager` 新增严格 `getPtyKindFor`（无 active 回退）与 `isLiveClaudeProject`；放开 `interceptor.markSessionStart` 跨项目守卫——hook cwd 命中存活 ccv 项目时按其 project 钥控 `beginResumeSwitch`，并行 viewed 项目也能真切换重绑。注入走 SessionStart hook 已有的 `beginResumeSwitch`/`_resolveResumeSwitch` 链路，writer 接管目录/claim/释放旧绑定不变。已知限制：`?project=` 的 `currentSessionUuid` 始终为绑定项目，并行 viewed 项目列表可能无蓝点。Coverage: `chat-queue-resume.test.js`, `resume-route.test.js`, `pty-manager-gap.test.js`, `v2-resume-switch.test.js`, `interceptor-resume-crossproject.test.js`, `resume-sessions-map.test.js`, `resume-history-menu.test.js`, `resume-history-i18n.test.js`.
- c12e828: fix(multi-project): the chat panel now follows the viewed instance's project when two same-basename projects run from different directories. ccv stamps each new session dir's `meta.json` with its owning full `cwd` (from the `x-ccv-project-dir` self-report, normalized lexically — no realpath), and the `/events` cold-load fallback is scoped to the viewed instance's cwd (resolved from its live PTY record) instead of serving the newest content-bearing session from the whole shared basename pool. Same-cwd twin collaboration is unaffected (same cwd always matches); a legacy session with no `meta.cwd` stays eligible (never mis-excluded into a `sid-not-found`); a dead instance (no live record) conservatively degrades to today's whole-pool behavior. Forward-looking: only sessions created after this change carry `meta.cwd`, so pre-existing cross-dir history may still be served to either view until those sessions age out. Two further open (fail-open, never mis-excluding) gaps, out of scope here: an in-terminal `/cd` has no live hook to update the PTY record's `s.cwd`, so a post-`cd` session is stamped with the new cwd while `targetCwd` still resolves to the original spawn cwd (degrades to the old cross-project serve); and a `?project=` view with no `?instance=` is intentionally not cwd-filtered (exactly the pre-change behavior). Coverage: `v2-session-select.test.js`, `v2-layout-normalize-cwd.test.js`, `events-samename-cwd.test.js`.
- ddff9be: fix(multi-project): project-scoped READ routes (file tree / file content / git / skills / memory / claude-md / expert / search) no longer return HTTP 400 "ambiguous project name" when two same-basename projects run at once. The frontend now sends the per-instance `instanceKey` (`?instance=` / body `instance`), and the server's view-root resolves it to the exact project directory (falling back to name-based resolution for a stale/unknown key). Stats endpoints are unchanged (two same-name projects share one stats file). Coverage: `view-root.test.js`, `view-routes-project-r4.test.js`, `api-url-gap.test.js`.
- d63b255: fix(multi-project): all view-scoped READ panels (file tree / skills / git status+repos / expert / search / file content) no longer return HTTP 400 "ambiguous project name" on the BOUND view when two same-basename projects run at once. A new module-level view-scope singleton (`utils/viewScope.js`, mirrored from App state each update) is now the single source of truth, and `withViewParams` falls back to its instance when the caller passes none — so every view-scoped read disambiguates the two same-name projects centrally, instead of threading `instance` per call site. The same bound-instance fallback is applied to the remaining bare-`viewedInstance` channels: the terminal WebSocket handshake (`TerminalWsProvider`) and the resume-session POST, which would otherwise attach the wrong same-name twin / 409 "ambiguous". The project-stats / proxy-stats presence oracles are routed through the same helper too (their data stays name-shared; only the oracle needs the disambiguator). Also fixed: the request-detail fetch built its `v2:<project>/<sid>` token from the BOUND `projectName` instead of the viewed project, so opening a request from a viewed (parallel/same-name) project 404'd `/api/v2-entry` when viewed ≠ bound — it now uses the viewed project. MobileGitDiff's hand-built `?project=` is routed through the same helper. Mobile is a documented boundary (no bound-instance fallback; predominantly single-project). Also removes the temporary `[ccv-dbg]` debug logging from `resume.js`. Coverage: `view-scope.test.js`, `resume-route.test.js`.
- ddff9be: feat(web): same-name project tabs/chips now disambiguate as `name [1]` / `name [2]` (cwd-lexicographic, respawn-stable), with the ordinal rendered as a non-shrinking span so a long name's ellipsis can't clip it, and the tab hover tooltip showing each project's full directory. Also fixes two same-basename tabs lighting up at once when no parallel view is attached — the bound tab is singled out by its instanceKey (the server's attached PTY), leaving the switching path untouched. Coverage: `resume-sessions-map.test.js`.
- ddff9be: fix(multi-project): the bound project's tab now highlights instantly and correctly — viewing is computed client-side (via a new `currentInstanceKey` from /api/live-processes + a pure `resolveBoundInstance` tiebreak) instead of the shared, poll-lagged server `active` pointer. This removes both the "bound tab never lights" bug and the click→highlight delay, and works across multiple clients. Coverage: `resume-sessions-map.test.js`, `resume-route.test.js`.
- 3099a75: fix(web): **修复发问按全局 activePtyKey 定向导致 [终端] 对、[对话] 错（切项目后立即发问进错进程）** — 切到并行项目 tab 后立即发问时，输入经 `writeToPty → _active()`（服务端全局单指针）进了上一个项目的 PTY，回复写进该项目会话，[对话] 正 viewing 新项目于是看到错项目的回复。现发问改为按锚定向：前端发问帧携带当前 viewed 项目的 `{ project, sessionId }`（`sessionId` 由 [对话] 当前会话 `_seqEpoch` 派生，附着历史会话时不带）；服务端新增 `writeToPtyFor`/`writeToPtySequentialFor` 按 `sessionId→project→active` 三级回退路由到目标 PTY（绕开全局 activePtyKey），PTY record 新增 sessionId 索引、由 v2-writer 在请求解析出会话时经 `setOnSessionResolved` 回调喂入；busy 队列注入同样透传锚。缺锚帧退回旧行为兼容。Coverage: `pty-manager-anchor.test.js`, `terminal-anchor.test.js`.
- 3099a75: fix(web): **修复流式中切换 viewed 项目导致对话区串扰（终端对、对话错）** — 在某项目 tab 发起对话流式进行中立即切到另一项目 tab 时，旧项目的实时回复会混进新 viewed 项目的对话区。双根因：①前端 `_resetForViewSwitch` 清了 streamingLatest 但漏清 `_pendingEntries`/`_flushRafId`——切换前已入缓冲的旧项目流式 entry 在切换后下一帧被合并进新 viewed 的 requests（对齐 `handleDetachView`/`_teardownTransientLiveState` 补清）。②服务端 `_feedForSessionDir` 找不到对应项目 feed 时曾兜底到绑定项目 feed，把无 feed 项目的 live activity 错投给绑定项目的 viewer——改为"无 feed 即弃"（lazy feed 语义：没人 view 就不广播），仅当会话目录不在任何项目根下才保留绑定兜底。Coverage: `stream-switch-bleed.test.js`.
- c63b331: Render user chat messages as markdown with light-on-dark bubble colors
- 3099a75: fix(server): **/api/v2-entry 的预期内 404 不再刷 stderr** — 点开请求列表某条 v3 行详情时，若该会话目录已被 quota 剪枝 / `/clear` 清理，`validateLogPath` 抛 NOT_FOUND，此前被 `console.error` 当异常打进终端（一条预期内的「详情目标已不存在」）；现 NOT_FOUND 不再上报（404 照常返回前端，前端有兜底），只有真异常（ACCESS_DENIED / 500）才打 console。Coverage: `v2-entry-endpoint.test.js`.
- 3099a75: fix(web): **修复附着撞名项目时文件树/Git/技能等只读面板全部 Failed to load** — 工作区注册表同名不同路径残留（如项目搬过目录）会让 view-root 解析硬 400 ambiguous，附着该项目时整个左侧只读面板不可用。现 `resolveViewRoot` 撞名改三级裁决：恰好一个活 PTY → 采用其真实目录（附着=看正在跑的项目，live 记录权威）；无活 PTY → 剔除目录已消失的 registry 候选，剩唯一则采用；仍有多个真实候选才保持 400 不静默选错。同名的 bound-by-name 不再无条件短路——绑定项目与并行项目同名且并行项目在跑时，`?project=` 正确解析到并行项目而非绑定目录。`registerWorkspace` 顺带自愈：注册时剔除同名且 path 已不存在（仅 ENOENT/ENOTDIR，瞬时不可读挂载不误删）的旧条目。文件树错误态由裸「Failed to load」改为展示服务端返回的具体原因（新增 `ui.fileExplorer.loadFailed` ×18 locales，根目录与子目录加载共用，切换项目前清旧错误）。Coverage: `view-root.test.js`, `workspace-registry.test.js`, `new-ui-i18n.test.js`.
- 6e43978: feat(web): **刷新后记住并行工作区视图** — 切换到的并行项目（chip/tab 点击或并行 /resume）现持久化到 `localStorage`（`ccv_viewedWorkspace`：project + instanceKey + cwd），刷新时先对 `/api/live-processes` 校验再恢复，不再总是回落到绑定项目。instanceKey 失效（进程/服务器重启重铸）时按 cwd 重解析新实例；同名项目歧义一律回落绑定，绝不按名猜测。真实用户动作（detach / bound resume / launch / return-to-list）统一清除记录；`workspace_started/stopped` 为全客户端广播，刻意不在此处清除（避免误删其他标签页刚持久化的工作区）。name-only 恢复时优先带上存活实例的 instanceKey，保持服务端 instance-no-session 守卫生效、避免瞬态串项目。Coverage: `viewed-workspace-storage.test.js`.

## 1.8.20

### Patch Changes

- 4c5e633: Unify local config JSON writes behind a single locked + atomic store kernel and collapse the multi-writer config files.
  
  - New `server/lib/json-store.js` kernel: `readJsonSafe` / `writeJsonAtomic` / `mutateJson` (async lock) / `mutateJsonSync` (sync lock) / `withJsonLock` / `applyJsonPatch` / `lockPathFor`, reusing `async-file-lock` and `renameSyncWithRetry`. Lock name is derived from the data file (`<file>.lock`), fixing the old fixed-basename collision.
  - `preferences.json` writers are converged: `im-config.js` was previously neither locked nor atomic, `auth.js` was atomic but lock-free (a known lost-update window). Both now do read-merge-write inside the kernel's sync lock, sharing one `preferences.json.lock` with the async `mutatePrefs` path.
  - `profile.json`'s four write sites (interceptor + preferences routes) now write atomically via the kernel.
  - Migrated `prefs-store`, `workspace-registry`, `session-pin-store`, and `ask-store` onto the kernel without changing their public signatures.
  
  No behavior change for readers; this is the prerequisite for consistent on-disk state (and any later cloud projection).
- 3e7f047: Encrypt cc-viewer's local credentials at rest in a new AES-256-GCM vault, separate from plain config.
  
  - New `credential-vault.js` (AES-256-GCM, per-record random IV, machine-local `master.key` at 0600), `credential-store.js` (vault-backed `credentials.json` at 0600), `credential-access.js` (read-plain / write-cipher / migrate / fallback with fail-closed semantics), and `credential-migrate.js` (one-time startup migration).
  - Proxy profile `apiKey`s, the LAN password (`auth.password` / `authByProject.*`), and IM app secrets are moved out of `profile.json` / `preferences.json` into the vault. Low-sensitivity IM cred fields (appKey/appId/botId) stay base64. Plain config files no longer carry these secrets.
  - Fail-closed everywhere: a profile whose apiKey can't be decrypted is dropped from routing (never forwards your default credential to a third-party host), and an unreadable LAN password denies remote access instead of falling back to the empty-password allow-all.
  - Startup migration is idempotent with write-then-read-back verification; a differing on-disk plaintext wins. `config-backup` now also backs up `credentials.json` + `master.key` and keeps historical plaintext backups as a recovery path.
  - The vault files (`credentials.json`, `master.key`) are denied to IM-driven sessions and the remote file API (im-deny, permissions.deny, file-access-policy).
  
  No action is required on upgrade: existing plaintext/base64 secrets are migrated automatically on first start, with a pre-migration backup kept.
  
  **Upgrade step — restart everything:** after upgrading, restart all running ccv processes **and any in-flight `claude` sessions** (which carry a long-lived, already-injected copy of the old interceptor). A stale reader would serve a stripped `profile.json` whose `apiKey` is now empty; with an empty key the old interceptor skips the auth rewrite but still rewrites the URL, forwarding your default Anthropic credential to a third-party baseURL. The fail-closed guard only exists in the new code, so it cannot fire in an old process.

## 1.8.19

### Patch Changes

- feat(im): **IM 会话弹窗头部新增「停止」按钮 + 修复停止清空配置** — 「已连接 :端口」状态标签旁加停止入口,Popconfirm 二次确认后 POST /config {enabled:false, applyProcess:true} 停用该平台(停进程并写盘,重启不再自动拉起)。服务端 /config 对「只动 enabled」的 body 改为 read-merge-write,修复停止误清空 appKey/白名单/region 等字段的 P0;「停止」在启动轮询中禁用避免竞态。仅本地存活 worker 显示,停用后徽标即翻「未连接」并出现「启动」。设置面板另加独立「保存」按钮(applyProcess:false 只存盘不驱动进程),与启动/停止解耦。新增 ui.im.stopConfirm/stopFailed(×18 locales)。Coverage: `im-quit-button.test.js`, `im-save-button.test.js`, `im-status-i18n.test.js`, `api-im.test.js`.
- feat(chat): 任务列表 HUD 明细由原生 title 提示改为 antd 气泡 — 任务 label 的长 description 改用悬停 Popover 气泡卡展示(可滚动、可选中复制、保留换行),折叠态当前任务、进行中 activeForm、负责人徽章与展开/收起按钮的原生 title 一并换成 antd Tooltip,气泡主题跟随全局明暗。Coverage: `task-progress-hud.test.js`.

## 1.8.18

### Patch Changes

- 0670581: fix(chat): **[对话] 面板偶发冻结（冷摄取闸门异常闩死）** — load_end 分帧管线（reconstruct → slim → process）此前没有异常兜底，任一条目在 batch 路径抛错（如 batch 侧缺 null 守卫的 `entry.timestamp` 解引用）都会让 `_ingestRunning` 永久保持 true，此后所有 live 条目堆进 `_liveGateBuffer` 永不泄洪——对话停止刷新且内存持续增长；同时服务端 30s ping 持续续期前端 45s 心跳看门狗，自动重连路径永不触发，只能刷新页面恢复（[终端] 走独立 WebSocket 不受影响）。现两个管线入口加 try/catch 并按 token 校验复位闸门、按到达序泄洪缓冲、按已提交基线重建去重索引并解除 loading；batch 路径补 null 条目守卫（与 live 路径对称）；v3 delta 改为 buildEntry 成功后才标记去重 key（此前抛错则该 seq 永久丢失）；v3 冷装配窗口抛错时泄洪已缓冲帧而非搁浅。
- 0670581: fix(sse): **客户端写失败时上报并关闭连接以触发前端重连** — `_safeSseWrite` 的写入异常此前只把该客户端从广播数组里静默剔除，既不结束响应也不上报：连接与 30s ping 仍在，浏览器心跳看门狗被 ping 持续续期 → 前端永不重连、对话数据永久停更（终端 WebSocket 独立故不受影响）。现写异常经 `reportSwallowed('sse.safe-write')` 上报并 `end()` 关闭连接，前端按既有自动重连流程恢复。
- 8923322: chore(ultraplan): **代码专家评审结论处置规则文案优化** — UltraPlan 代码专家提示词中评审建议的处置行由「采纳 P0、P1 视情况（具体且低风险时）采纳、P2/P3 延后」调整为「采纳 P0；P1 与 P2 视评估选择性采纳；忽略 P3」，code-expert.json、18 语言版 UltraPlan.md 与 ultraplanTemplates.js 共 20 处同步更新。

## 1.8.17

### Patch Changes

- feat(git): 本地未推送 commit 行尾徽章由文件数改为 +n/-n 行增删统计；恢复 commit 文件的真实状态字母（A/M/D），rename 以真实 A+D 路径呈现；零行统计的 commit（纯二进制/纯改名/mode-only）回退显示文件数。

## 1.8.16

### Patch Changes

- feat(system-prompt): kimi-k3 preset 新增异步结果反轮询规则（等待 teammate/后台任务时停止调用工具、结束回合）；移除全部 system prompt 模板中的 defensive-engineering 句（systemPromptModel + 7 个 preset）。

## 1.8.15

### Minor Changes

- 085c215: feat(proxy): system 热切换渲染改用启动期变量快照，热切换首请求即生效（消除人格错配），并修复多处 system 改写缺陷。
  
  渲染机制重构：热切换 system 文本渲染不再走 setImmediate 异步旁路（旧实现首请求沿用上一个模型 persona/cc 默认——模型 A 用人格 B，反复切换时持续错配），改为启动期按 launchInfo 发布 `${...}` 变量快照（git/os/env/memory 等与启动文本一致，每次 launch 覆盖；启动无注入时也兜底收集一次，热切换渲染 preset 不再产生空 `${memory.dir}`/`${os.*}`），热切换渲染仅 time.date/model.name 实时、其余复用快照——渲染变纯字符串操作、无现场 git 子进程，切到非启动模型时同步选择 + 注入，首请求即用新模型人格。hook 同步段不再有 spawnSync。
  
  修复的改写缺陷：live 门从 mainAgent===true 解耦为 _proxyRole==='main'（override 自定义 persona 主场景特性不再整体失效）+ 短路口在 live 启用时强制分类（teammate/subagent 不再被误注主 persona）+ SDK 命名队友/匿名子代理经请求头 x-claude-code-agent-id 判据拦截；override 真整段替换（保留 billing 前缀块 + CLI 官方身份行块，其余 persona 块替换，cache_control 断点继承不丢失，override 文本撞保留判据不再每请求累积）；append 保留块（billing/身份行）永不并入 + 手动 --append-system-prompt[-file] 纳入手动优先；replaceTopLevelSystem 候选扫描深度感知，allowPrepend 不再把 persona 注到工具 JSON Schema；F2 resume pin 不被覆盖；proxy 死门修复。
  
  行为变化：system 文本随主模型热切换由「下一次 API 请求生效」改为「立即生效」；git/env 等模板变量冻结在启动值（与启动文本一致，会话中途改分支/MEMORY.md 不反映到热切换文本）；启动无注入时也会在启动期收集一次变量快照，热切换渲染 preset 不再出现空 `${memory.dir}`/`${os.*}`。
- 5939b38: feat(system-prompt): 内置 preset 族系合并与别名扩展。Qwen-3.7-Max preset 合并为族系条目 Qwen-3（`match: qwen-3`，覆盖 qwen-3.5/3.7/3.8/coder 等整个 Qwen-3.* slug 家族）；新增 `deepseek-flash` 模型 id 别名（等同 deepseek-v4-flash，与 k3 同机制，用户条目与内置层同时生效），`deepseek-flash` 的上下文窗口档位同步对齐 1M；7 个内置 preset 增补通用条款（write-code-reads-like-surrounding-code / report-outcomes-faithfully / deepseek-v4-flash 补 system-reminder 说明）。改名兼容：旧墓碑 `QWEN-3.7-MAX` 自动归一为 `QWEN-3`，此前禁用该 preset 的用户 opt-out 继续生效；别名表查询改为原型安全（`constructor` 等模型 id 不再使匹配静默失效）。另修复 proxy 路径（ccv run / Electron tab）角色分类不读 `x-claude-code-agent-id` 头的缺陷——header-only 子代理（body 无角色标记的 SDK 身份行形态）此前会被误判 main 并注入主 persona，现与 fetch hook 判据对齐（named→teammate / anon→subagent）。

### Patch Changes

- 5939b38: fix(proxy): system-prompt 快照绑定(Bind A)的一次性闩不再被小模型旁路请求烧掉。会话首个 main 形状请求是标题/压缩等小模型调用时,live 层已把 body.system 改写成该模型人格 → 内容匹配失败,而旧实现在此处烧掉一次性闩,导致后续真正带注入人格的请求永不重试、会话快照永不落盘,之后所有 `-c`/`-r` 恢复都走「无记录不注入」路径(注入丢失、前缀缓存全量重写)。闩改为只锁成功消费;空注入会话的 empty 兜底语义不变。另修复 review 发现的 proxy 角色分类不读 `x-claude-code-agent-id` 头(header-only 子代理被误注主 persona)、热切换渲染在启动无注入时变量快照为 null(preset 的 `${memory.dir}`/`${os.*}` 渲染成空串)、QWEN-3 族系合并后旧墓碑(QWEN-3.7-MAX)静默失效(加一次性改名映射)、deepseek-flash 简写上下文窗口档位未对齐 1M、别名表原型键查询缺陷。
- 60d20e6: 修复 server.test.js 在 CI 上反复出现的 `write EPIPE` uncaught flake：根治点在 `execWithStdin`（git check-ignore 封装）——其 `child.stdin.write/end` 此前未防护，子进程先于 stdin 写完即退出（非 git 目录 / 超时 kill / 二进制缺失）时向已关闭管道写入抛 EPIPE，冒泡成 uncaughtException（`child.on('error')` 只捕获 spawn 失败，不捕获 stdin 写入错误）。补 `child.stdin.on('error')` + write/end try/catch + 单例 settle，早退子进程优雅 resolve 不再冒泡。此前三次针对 SSE 路径的修复（await stopViewer / res.destroy / close SSE gracefully）未触达真正的 stdin pipe，故未根治。
- 085c215: 修复 SSE 请求进行中刷新页面导致「对话」空白或只显示旧对话直到本轮结束：批量合并路径放行 messages 已知全量的 in-flight 载体（v3 wire `_v3Assembled` / v2 transcript `_syntheticV2`，legacy v1 delta 占位仍拦截），in-flight 条目合并不再抹掉上一轮的 Last Response，冷加载源在首轮进行中时直接 serve 当前会话目录而不再回退上一段对话（v3 wire 限定，legacy `CCV_WIRE_V3=0` 行为完全不变）。注意：修复后刷新看到的是当前会话的完整前缀（含刚发出的提问），上一段旧对话不再随冷加载返回（单会话冷包语义）；移动端 `?since=` 增量重连在 IndexedDB 缓存恢复竞态输掉时仍可能短暂只显示增量窗口（预存竞态，非本次引入）。
- 5939b38: feat(cli): 终端集成可观测与裸续接检测(静默)。安装/升级输出提示 shell hook 需新终端生效;`/api/claude-settings` 暴露 shell hook 安装状态(只读探针,绝不自动改用户 rc),hook 缺失/损坏时仅在浏览器控制台记一条诊断日志(不弹窗);新增 resume watchdog —— 检测到「transcript 在写但请求未经 ccv」的裸 `claude -c` 续接时(注入丢失、前缀缓存将全量重写)仅控制台记录,不打扰用户。README 补充「从终端继续会话的正确姿势」(hook 生效条件、绕过后果、~5 分钟缓存 TTL)。

## 1.8.14

### Patch Changes

- File explorer: the header "open project folder" icon now always opens the in-app web file browser (FileBrowserModal) for both local and remote access, instead of shelling out to the OS file manager on local access; tooltip updated to "Browse project files" (18 locales).
- File-type icons: colors are now theme-adaptive (dark/light) via a set of `--file-icon-*` CSS variables — fileIcons.jsx references the variables and global.css defines them per theme (same pattern as avatar colors), so Office (Word/Excel/PPT) and other brand hues stay legible in the dark theme and switch instantly without a re-render.
- File browser: per-file-type SVG icons on a shared folded-document base shape (strokeWidth 2, house style) — code/markup/data/document/image/video/audio/archive/pdf/office/font/binary each get an embedded glyph, replacing the single generic grey document for archives, PDFs, office, media, fonts and binaries. Classification extracted to a pure `fileTypes.js`; the two drifted mobile copies (MobileFileExplorer/MobileGitDiff) now reuse the shared module with the unified folder color.
- Task-list HUD: per-task progress dots on the collapsed strip (grey checked disc = done, pulsing primary disc = running, hollow ring = pending; expanded rows share the same dot component), and the task list now resets on each new user prompt (new UserPromptSubmit managed hook → server-side reset with a session-equality gate; tasks the model keeps using are rebuilt via TaskUpdate stubs).

## 1.8.13

### Patch Changes

- File browser modal: in-project drag-move (grid cells / tree rows / breadcrumbs / blank areas as move targets, hover auto-expand); fix `/api/move-file` rejecting `toDir: ''` so "drag to blank = move to project root" works. Also in this release: modal file upload (toolbar button + zoned drag-drop) and zone-scoped global drag feedback (chat+terminal zone mask, modal-open suppression).

## 1.8.12

### Patch Changes

- 865604d: 文件浏览弹窗网格中图片文件直接显示缩略图（懒加载，加载失败回退通用图标）；/api/file-raw 新增 bmp/avif 内联 MIME 支持。

## 1.8.11

### Patch Changes

- 71cee60: fix(ci): close the three gaps that made release failures recur. (1) `bump-homebrew` in release.yml now `needs: npm-publish` (not `publish`) — it was racing the npm registry write and timing out its poll every release (v1.8.8/1.8.9/1.8.10) because it only waited on the GitHub Release job. (2) A cheap `verify:tarball-drift` guard (scripts/verify-tarball-drift.mjs) now runs in every `pretest*` hook and fails the local suite when a publishable source file (server/, concepts/, ultraAgents/, plugins/, @ccv/core/src) is added/removed without regenerating `scripts/tarball-baseline.json` — previously only the slow `verify:tarball` (not in pretest) caught this, and only in CI. (3) CLAUDE.md now documents the baseline-regen rule and warns against pushing a feature together with its changeset (which skips the per-commit CI run).
- feat(chat): backtick-wrapped local file paths in the conversation become clickable when the file actually exists. Inline code spans whose text looks like a local path (strict heuristic: separator or filename extension required; schemes, `..` segments, version/date dot-chains rejected) are tagged at render time with an inert `data-md-path-candidate` marker — the render pipeline stays pure and cache-safe. A `:N` / `:N-M` line suffix (`apps/web/src/.../ChatView.jsx:3012-3015`) is parsed into `data-md-file-line` and the desktop click targets that line via the existing `scrollToLine` viewer plumbing (system-opened types like PDF/Office open externally and drop the line). After mount, ChatView batches candidates to a new `POST /api/files-exists` endpoint (≤50 paths per request, 1024-char path cap, uniform `{exists:false}` for missing/denied/outside-allowlist — no reason leakage, same `isReadAllowed` policy as the read routes) and upgrades only confirmed files with `data-md-file-verified`: dotted underline at rest, solid border + link color on hover (no background change, no hover underline — keeps the text readable), click opens the embedded file viewer via the same pipeline as tool-call file paths (desktop: file tree auto-expanded; mobile: MobileFileExplorer). Non-existent paths stay plain `<code>` with zero behavior change; negative verdicts carry a 30s TTL so a file created after being mentioned still becomes clickable. Read-only surfaces (IM conversation drawer, team session modal/popovers, memory popovers) never get the verified marker and are unchanged.
- feat(chat): markdown links in the conversation no longer navigate away from the app. External links (http/https/protocol-relative/mailto) render with `target="_blank" rel="noopener noreferrer"` and open in a new tab (in the Electron app they are handed to the system browser via a `setWindowOpenHandler` guard; same-origin windows such as the log viewer still open in-app). Local file links (absolute/relative paths and `file://` URIs) are tagged with a normalized `data-md-file` path and open in the embedded file viewer — same pipeline as tool-call file paths, with the file tree auto-expanded; on mobile they open the mobile file explorer. In read-only surfaces where in-app opening isn't wired (IM conversation drawer, team session modal/popovers), local file links are swallowed instead of navigating away. Anchors and other schemes keep their previous behavior.
- feat(skills): all three skill-add entries (folder / .zip / SKILL.md) now share one strict server-side spec check: SKILL.md frontmatter must contain a valid `name` and a `description` (new error codes `INVALID_FRONTMATTER` / `MISSING_NAME` / `INVALID_NAME` / `MISSING_DESCRIPTION`; intentional behavior change — loose installs that previously fell back to the file/zip name are now rejected). Both upload entry points (user-level and per-IM) map the codes to the same localized messages, and the frontmatter parser now tolerates CRLF line endings (Windows-authored SKILL.md).

## 1.8.10

### Patch Changes

- caaab3d: fix(chat): User Prompt Nav — two fixes from issue #142. (1) Switching the UI language now refreshes the nav badges/title instead of staying in the previous language: the nav-build cache key (`_navCacheKey`) now includes `props.lang`, since the cached popover content holds already-translated strings. (2) A Plan/Ask card at the END of a session is now attributed to its own session (and shows its real time) instead of tipping the session divider into the next one: session attribution and the time label use the assistant bubble's `displayTs` (the producer request's ts), not the carrier `timestamp` (which is already the next session's first entry ts). Also hardens the tool-name lookup with `Object.hasOwn` so a `tool_use` block named `constructor`/`toString` can't produce a phantom nav entry. Coverage: `promptNav.test.js` (producer-session attribution across a boundary, carrier fallback, prototype-member guard).
- 36df32b: fix(server): allow authenticated remote admins to use management endpoints (container/cloud deployment). Previously every management route was hard-gated on `isLocal` (loopback socket peer), which assumes the admin sits on the host machine. In a single-container or cloud deployment the admin's browser is remote, so configuring the DingTalk/IM integration failed with "保存失败: Loopback only", and the start flow reported "启动失败: worker 未在限定时间内就绪" because the status poll never received the `process` field.
  
  `decideAuth` (the single auth decision function in `lib/auth.js`) now also returns an `isAdmin` flag computed from the credential-bearing allow branches (loopback / valid `?token=` / valid password-login cookie) — so the elevation can never drift from the gate. Empty-password mode is deliberately NOT admin: it grants read access but keeps destructive/admin actions credential-or-loopback gated, so an open instance can't be hijacked by every network client. `server.js` attaches `isAdmin` as `req.ccvIsAdmin`. Management routes (`im`, `dingtalk`, `auth`, `project-prefs`, `preferences`, `skills`, `voice-pack`) accept `isAdminReq(req, isLocal)` instead of a bare `isLocal` check. The IM/DingTalk `status` endpoint now returns the full `process`/`pid`/`connection` (including `lastError`, so the header chip can render the real connection error) to an authenticated remote admin; only the plaintext secrets stay loopback-only. `/api/preferences` also returns a `_isAdmin` flag (and emits `_projectPrefsKeys` to a remote admin) so the admin-only settings UI shows for a remote admin, not just for loopback — the frontend (`AppHeader.jsx` desktop + `Mobile.jsx`) now gates the project-prefs management entry and the Claude executable selector on `preferences._isAdmin` instead of the loopback-only `_isLocal`. The internal machine bridges (hook notifies in `events.js`, `streamChunk` in `ask-perm.js`) remain strictly loopback + `INTERNAL_TOKEN` — they are not relaxed by `isAdmin`. The IM worker still binds `127.0.0.1` (single-container loopback probe is unaffected). No listen-address, port, or `CCV_HOST` behavior changed.
  
  Coverage: `is-admin.test.js` (new), `auth-lib.test.js` (decideAuth isAdmin branches), `branch-routes-im.test.js` (remote-admin status/config + secret/lastError non-exposure), `api-dingtalk-gap.test.js` (DingTalk remote-admin status/config/test tiering), `task-event-route.test.js` (B-class bridges stay loopback-locked even with a valid token).

## 1.8.9

### Patch Changes

- feat(chat): the User Prompt Nav now surfaces executed Plan (ExitPlanMode), AskUserQuestion, and UltraPlan prompts as navigable entries, interleaved chronologically among the user prompts, each with a distinguishing colored badge (Plan = primary-blue outline, Ask = success green, UltraPlan = solid primary blue, matching their in-chat card/tag colors). `buildPromptNavItems` additionally scans each assistant bubble's content for the full-display tool_use blocks (whose bubbles are never merged in minimal-chat, so every card keeps a stable scroll target) and reads ChatView's `isUltraplan` prop for UltraPlan prompts; Plan shows the plan's first heading, Ask the question text, UltraPlan the task blurb. Clicking scrolls to the containing bubble with the existing highlight. The nav build is now cached on a content fingerprint (allItems/mainAgentSessions refs + filter state + visibleCount) instead of the per-render `visible` slice, so streaming no longer re-scans every assistant bubble each render. New i18n keys `ui.navBadgePlan` / `ui.navBadgeAsk` (×18 locales; UltraPlan reuses `ui.ultraplan`).
  
  fix(chat): the task-list HUD expand chevron no longer flashes blue on hover — it now uses the neutral surface hover (`--overlay-light-medium` + `--text-primary`) like the other toolbar icon buttons, in both light and dark themes.
  
  fix(tests): the win32 reveal-file explorer.exe capture stub appends (>>) instead of truncating (>), and the win32 cases read only the line appended after their baseline offset — eliminating the intermittent wrong-path failure when a prior test's detached spawn landed its capture late.

## 1.8.8

### Patch Changes

- ba3eee8: feat(files): remote (non-127.0.0.1) sessions get a "Download to local" item in the file-explorer right-click menu, streamed through the new `GET /api/download-file` attachment endpoint.
- 57798b7: fix(logs): log-management modal — project switch no longer lags one round (refetch now runs in the setState callback, in both the selector change and the modal-reopen/migration-done paths), the pager is hidden entirely when a project has a single page of sessions (explicit `total > pageSize` gate instead of antd's `hideOnSinglePage`, which flickered while totals were stale mid-switch), and page-number items get a 4px gap.

## 1.8.7

### Patch Changes

- d5e66ec: Headless `-p` / `--print` and one-shot `ccv run` sessions now carry ccv's enhanced context without starting the GUI. The `runProxyCommand` link runs the full system-prompt pipeline (`resolveLaunchSystemPrompt`), so `CC_SYSTEM.md` / `CC_APPEND_SYSTEM.md` / model-specific `system_prompt/` entries are injected exactly as in the PTY path — landing before a literal `--` so prompt text stays intact — and the link now sets `CCV_CLI_MODE=1`, so a one-shot run no longer prints the "CC Viewer started" GUI banner.
- cdabb27: Footer geo badge (CountryFlag) now only mounts for Anthropic official subscriptions — the endpoint must be official (proxyOfficialDefault) AND plan-usage headers must have been seen; third-party proxy / self-hosted profile users no longer see the flag or fire the ipinfo.io/ipwho.is/ipapi.co lookups.
- bd50636: Search: move the node fallback engine's file scan into a worker thread so large codebases no longer freeze the server (Electron tab backend stays responsive); virtualize the sidebar result list (react-virtuoso); add prev/next match navigation, a visible engine badge, and a slow-search hint when ripgrep is absent.

## 1.8.6

### Patch Changes

- a70440e: feat(chat): new "Minimal conversation" preference (default on; stored `false` is respected, only fresh installs default on) merges an agent's consecutive tool-only turns into one bubble — appended system prompts fold into a grey Claude icon with a hover popover, tool pills show their own call time on hover, thinking stays a row inside the bubble; text turns and full-display tools (Edit / Write / plan / AskUserQuestion / Agent / TaskCreate / SendMessage / Workflow) keep their own bubbles. Applies per agent (main, each sub-agent, each teammate) and only while "Show full tool content" is off.

## 1.8.5

### Patch Changes

- 1c5fada: feat: live task checklist HUD — surface the Claude Code task strip (TaskCreated / TaskCompleted hooks + PostToolUse TaskUpdate via a new task-bridge) docked above the chat composer in cliMode, expandable to the full task list.

## 1.8.4

### Patch Changes

- fix(v2): exclude proxy_*.jsonl retry-stat shards from legacy v1 log sniffing, so proxy users (incl. fresh installs) no longer get a spurious "发现旧格式日志" migration prompt

## 1.8.3

### Patch Changes

- 8fb468d: fix(system-prompt): add a "Waiting on background agents" section to the Kimi K3 and Kimi K2.7 Code presets — verify teammate status via the `subagents/agent-*.jsonl` second source before waiting, read results back with `tail + jq` instead of a full Read, and cap idle waiting (change strategy after 2 empty rounds, escalate after ~10 minutes).

## 1.8.2

### Patch Changes

- 72c059f: feat(system-prompt): teammate no-wait guidance in all built-in model presets + new GLM-5.3 preset; feat(context): unrecognized models default to a 1M context window; feat(permission): permission auto-approve now defaults to a 3s countdown; refactor(footer): plain GitHub link (no star-count fetch) and the plan-usage pill hides when no usage data is available.
- feat(chat): raise the conversation render-window limits and the "load earlier" step — desktop now keeps the latest 800 items (was 400), Android mobile 400 (was 240), iOS 300 (was 150), and each "load earlier" click expands 300 more items (was 100) on all platforms. Older items remain on demand via the "load earlier" button, and the Android virtualized log-viewer path is unchanged.
- d858204: fix(git): the Git changes panel now shows local commits on branches without an upstream — previously `getUnpushedCommits` returned an empty list whenever `@{upstream}` failed to resolve (local-only branches never pushed with `-u`, deleted remote branches, repos without any remote, detached HEAD) and the frontend hid the whole "unpushed commits" section on `hasUpstream: false`, making those commits invisible. The server now falls back to `git log HEAD --not --remotes` (commits on HEAD absent from all remote-tracking refs, capped at 100 with the truncated badge), the panel's unpushed section renders whenever commits exist, and its header tooltip explains the no-upstream case (new i18n key ×18 locales).
- 1af3d64: fix(ultraplan): rework the "Test Analysis Expert" (测分专家) preset prompt — the plan phase is now an explicit Plan-tool workflow mirroring the Code Expert: if not already in plan mode, `EnterPlanMode` is called before synthesis, the test-analysis report IS the plan, and submission goes through two mandatory, non-skippable optimization rounds (round 1: 2-3 review agents examine the report-as-plan for coverage/technique/grounding gaps; round 2: `ExitPlanMode` approval with revise-and-resubmit on rejection). The Midscene.js YAML authoring rules are now a locked, self-contained snapshot inlined in the prompt (with `recordToReport` documented as a step-level key) — the GitHub repository reference is removed and fetching external Midscene docs is explicitly forbidden, so the preset works without GitHub access. Descriptions updated in all 18 locales — they now state up front that the preset is purpose-built for Midscene with its scope limited to UI-layer test analysis + Midscene YAML generation.

## 1.8.1

### Patch Changes

- fe0c52f: Built-in model system prompts are now default-effective, with an override + disable mechanism. The six shipped presets (`deepseek-v4-pro`, `deepseek-v4-flash`, `GLM-5.2`, `Qwen-3.7-Max`, `kimi-k2.7-code`, `kimi-k3`) are injected automatically at spawn when the resolved model matches and no user entry exists (workspace > global > built-in; user files always win — configurations that already have a matching user entry, like a global `K3_SYSTEM.md`, see zero change). **Note for Default-file users:** a built-in hit carries the same semantics as a user-entry hit — it fully replaces the Default `CC_SYSTEM.md`/`CC_APPEND_SYSTEM.md` sentinels for that launch (all six presets are override-mode), so if your resolved model is one of the six and you rely on the Default files, the built-in prompt takes over (visible in the launch log as `builtin:<NAME>`; disable per-model via the modal to keep the old behavior). The alias expansion now also covers bare shorthand ids with bracket suffixes (e.g. `k3[1m]`), so dormant user entries named for those models may newly match. New `server/lib/builtin-model-prompts.js` implements manifest-driven matching (reusing the `MODEL_ID_ALIASES` expansion so bare `k3` hits `kimi-k3`), per-scope tombstones (`system_prompt/.builtin-disabled.json`) that disable individual built-ins, and content-addressed temp-file materialization (read-back hash-verified) so injection stays on the `--system-prompt-file` path (snapshot pinning/Bind A unaffected; boundary markers stripped, `${...}` rendered by the usual pipeline). Failures in the built-in layer degrade to the Default sentinels (never throw). The Edit System Prompt modal shows built-in tabs with a Built-in badge — edit-and-save materializes an override, the tab × disables/enables via tombstone (new POST action with `bad_action`/`unknown_builtin` guards), and the header entry stays visible marked "Disabled" for re-enabling. `CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` and manual synonym flags keep their semantics; `system-prompt-status` mirrors spawn behavior and reports `builtinDisabled` when the current model's built-in is tombstoned. Docs updated across all 18 README locales.
- f28d9ca: Add a new "Test Analysis Expert" (测分专家) UltraPlan preset expert (`packages/content/ultraAgents/test-analysis-expert.json`). The preset drives a UI test-analysis workflow in local Claude Code: gated materials intake (system-analysis docs / requirements / SUT repo / environment context), multi-agent analysis, a test-point matrix with test-design decision rules (EP+BVA, decision tables, state-transition, pairwise, risk-based), then generation of Midscene.js YAML automation flows under an anti-oracle-compliance guardrail (expectations come from the specification, never from the current implementation — suspected-bug flows are isolated), plus static review-agent validation. UI layer only; generation only, never executes the flows. Title/description are inline-localized across all 18 languages.
- c185a74: Rename the Context tab's per-exchange "Turn N" concept to "Step N" — a complete session is one turn, and each user→assistant loop iteration inside it is a step. Covers the history-list and current-item labels plus the detail-panel chip (`Turn 22` → `Step 22`), the `ui.context.currentTurn`/`historyTurnNoTime` i18n keys (now `ui.context.currentStep`/`historyStepNoTime`, re-translated ×18 locales), and the ToolsFirst concept doc's cache-prefix diagram (×18 locales). Turn-end (Stop hook) naming is unchanged — it marks the end of the whole turn.

## 1.8.0

### Minor Changes

- dafe2bc: **Busy-queue floating bubbles with "Send now" for the chat composer (SDK mode + terminal-hidden mode).** Pressing Enter while Claude is running now queues the message server-side instead of silently swallowing it into an invisible queue: the queue is broadcast over the terminal WS (`queue-state`, replayed on reconnect) and rendered as floating bubbles stacked above the composer, each with a **Send now** button (interrupts the current run and injects that message immediately — Claude Code's native "Esc keeps what you queued and sends it right away" parity) and a remove (×) button. SDK mode: `sdk-manager`'s previously invisible `_messageQueue` becomes id-addressable `{id,text,ts}` items with broadcast-on-mutation, a shared `_interruptActiveQuery` core, and `sendQueuedNow`/`removeQueued`/`clearQueued`/`getQueueSnapshot` exports. PTY mode: new `server/lib/chat-queue.js` module (dependency-injected, unit-tested without node-pty) holds the queue and injects via the IM bridge's proven bracketed-paste path, gated on streaming state, pending approvals, PTY kind (never injects into a bare shell), and IM-injection mutual exclusion; a poll timeout never blind-injects (a mistimed paste could answer a TUI-native question prompt), it re-parks the item instead; a full queue negatively acks (`queue-rejected` → in-app toast) so an optimistically-cleared composer never loses a draft silently. Stop keeps queued bubbles parked (suppress-drain until a new turn starts); session/workspace switches clear the queue on both sides. New i18n keys `ui.chatInput.queueSendNow`/`queueRemove`/`queueHint`/`queueFull` × 18 locales.
- efc7f8e: `ccv -SDK` headless mode now shares the full PTY-mode surface: SDK launches run a headless `claude` subprocess through the same observation plane (loopback proxy + fetch hook + wire-format v2 storage + SSE streaming/typewriter), with synthetic display entries retired from the sdk-manager. Tool approvals (Bash/Edit/Write/NotebookEdit/WebFetch/WebSearch) ride `canUseTool` into the Web UI with allow/deny/allow-for-session; `AskUserQuestion` and `ExitPlanMode` use the same modal flow. A shared `server/lib/approval-policy.js` keeps the IM deny short-circuit (`CCV_IM_DENY`) and the npm-publish hard gate (forced approval even under `--d`) identical across both modes. The terminal WebSocket now connects in SDK mode too (user messages, approval answers, interrupt), query failures surface as an in-app toast, pending approvals survive a WS disconnect via connection replay (PTY perm hooks included), typing `/` shows the session's slash-command hint, and compaction boundaries render as a system notice. Launch args `--model`/`-c`/`-r <id>`/`--fork-session` map to native SDK options (spawn config extracted into shared `server/lib/launch-config.js`, consumed by both PTY and SDK launches with resume-pinned system prompts). Falls back to PTY mode when the Agent SDK is unavailable.

### Patch Changes

- 729b886: refactor(boundaries): **import-boundary gate + static-cycle breakup in packages/app** — internal decoupling round (no shipped-layout change beyond three added lib files): both remaining static ESM cycles are broken (`log-management.js ↔ v2/adapter.js` via the new shared leaf `server/lib/log-file-utils.js`; `model-system-prompts.js ↔ system-prompt-files.js` by sinking `isNonEmptyFile` into `server/lib/file-api.js`), `findcc.js`'s lazy dynamic import of the file-access policy is replaced by an `onLogDirChange` listener registry (policy registers at module load; notifications are now synchronous), `server/lib/project-prefs.js` no longer imports the stateful interceptor — the current project name flows through the new mutable leaf `server/lib/project-state.js` (pushed by the interceptor at module init / `initForWorkspace` / `resetWorkspace`), and `im-deny.js` is promoted to `server/lib/` root so `ask/perm-bridge.js` drops its cross-subsystem edge (a re-export shim keeps the old path). New CI/pretest gate `scripts/verify-boundaries.mjs` (`pnpm run verify:boundaries`) enforces the layering contract in docs/refactor/package-boundaries.zh.md (L0/L0-leaf/L1/L2/L3/L4 classes, R0–R7 rules, no static cycles, web→app seam) with a ratcheted allowlist (`scripts/boundary-allowlist.json`, 3 structural exceptions; stale entries fail the gate). Tarball layout changes only by three new lib files (one of them the im-deny promotion; the old path keeps a re-export shim); runtime behavior is unchanged (covered by the existing suite plus new unit tests: boundary-checker, log-file-utils, findcc-logdir-listeners, project-state).
- 20ccfb7: Move bundled content assets (`concepts/`, `ultraAgents/`, `server/imPreset/`, `server/imSkills/`) into the internal `@ccv/content` workspace package. `assemble-dist.mjs` copies them back into the package at build/pack time, so the published tarball layout is byte-identical (enforced by the new `verify:tarball` L4 gate); in the dev repo `server/_paths.js` resolves them live from `packages/content/` via sentinel-checked probes.
- 047db59: refactor(core): **extract shared isomorphic modules into `@ccv/core` (packages/core)** — the 12 CLIENT-SAFE judgment modules (the 4-file `src/utils/` seam contentFilter/requestType/teammateDetector/clearCheckpoint plus the 8 web-shared lib modules session-boundary/delta-reconstructor/v2-transcript-normalizer/context-rules/voice-pack-events/approval-modal-prefs/error-report/tools-xml-formatter) move verbatim into a private workspace package `packages/core/` and are imported everywhere as `@ccv/core/<name>`. The package is NOT published to npm: `packages/app` depends on it with a plain `"0.0.0"` version and lists it in `bundledDependencies`, so npm pack follows the pnpm workspace symlink and ships it as real files inside the tarball (`node_modules/@ccv/core/**`) — no registry fetch, no import rewriting, no build step. Dev resolution rides on `linkWorkspacePackages: true`; changesets keeps the plain-version internal dep out of its version graph via `bumpVersionsWithWorkspaceProtocolOnly: true`. The import-boundary gate gains a CORE layer (R8: core imports only core) and R6 is inverted — `apps/web` may no longer import `packages/app` at all; its cross-package imports go through `@ccv/core`. Core module unit tests live in `packages/core/test/`. The published `exports` map is unchanged (`.` and `./interceptor.js` only), so no public API is affected; the `src/utils/` deep paths that disappeared were never reachable through it.
- f9467bf: Reorganize the flat `server/lib/` namespace into semantic subdirectories (batch 1): `lib/im/` (IM bridge, config, lock, skills, process manager, dingtalk shims — 12 files), `lib/ask/` (AskUserQuestion store/reaper/constants + ask/perm hook bridges — 5 files), `lib/proxy/` (retry engine, stats, env, errors — 4 files). Pure `git mv` + specifier updates; no behavior change. Users' `~/.claude/settings.json` hook entries pointing at the old `server/lib/ask-bridge.js` / `perm-bridge.js` paths are rewritten automatically by ensure-hooks' stale-path healing on the next `ccv` launch (the hook command's `|| true` guard degrades silently to the TUI path in between — never a crash). The `GlobalSettings.md` hook-configuration docs (×18 locales) were updated to the new bridge paths.
- dafe2bc: **fix(logs): interrupted requests no longer freeze the offline/live conversation view (queued user prompts invisible).** An interrupted request (Esc/Stop, or the queue bubble's "Send now") never receives a `done` record, so its synthesized entries keep `inProgress` forever. The delta reconstructors skipped ALL `inProgress` rows — including checkpoint-shaped placeholders carrying the authoritative full conversation state — so the baseline lagged, the next completed delta failed its `_totalMessageCount` integrity check, and the poisoned freeze hid the ENTIRE rest of the session in the log-file view (queued follow-up prompts included). All three reconstruction APIs (`reconstructEntries`, `reconstructSegment`, `createIncrementalReconstructor` — covering the offline ingest, the client live SSE lane, and the server watcher/live-feed rebuilds) now absorb placeholder CHECKPOINTS into the baseline without touching the seq guard (a later completed twin at the same `_seq` still applies; re-applying a checkpoint is idempotent); placeholder DELTAS stay excluded (their twin may still re-deliver the same slice). Regression tests: batch absorb + integrity, stale-order/same-seq placeholder non-rewind, non-delta placeholder exclusion, segment-level absorb, and incremental baseline update with unchanged display semantics.
- dafe2bc: **fix(chat): queued/send-now user messages now render in the conversation panel.** After an interrupt-driven delivery (Esc/Stop, or the queue bubble's "Send now"), the client session tail held the aborted partial assistant while the next wire replay omitted it and placed the queued user prompt at the divergence point; the reverse-anchor window missed and the `newLen > curLen` fallback only pushed messages from `curLen` — permanently skipping the queued prompt (its reply rendered as an orphan assistant bubble). The fallback in `mergeMainAgentSessions` is now a deepest-common-prefix extension: it finds the longest fingerprint-matching prefix `L`, truncates the divergent tail (aligning the client with the wire truth), and appends `newMessages[L..]`. No-divergence cases degrade to byte-identical old behavior (`L === curLen`); zero-overlap degenerates to wholesale replace, matching the `_partialData` / shrink branches' wire-is-truth philosophy. Covers both SDK and PTY modes (the shared replay path; documented as WIRE_FORMAT.md §3.8). Regression tests added for the interrupt-divergence shape (tool_use/text variants), multi-queue chains, re-rendered partials, and the zero-prefix replace.
- 72551f6: Drop 7 loop-volatile dynamic system-prompt variables (`${git.status}`, `${os.uptime}`, `${os.freeMemory}`, `${terminal.columns}`, `${terminal.rows}`, `${time.current}`, `${time.iso}`) that drifted mid-session and misled context. Removed from the default template, the Dynamic Parameter Documentation (×18 locales), and `createSystemPromptVariables`; stable identifiers (`git.branch`/`recentCommits`, `time.date`/`timezone`, etc.) stay. User templates referencing a removed placeholder keep the literal text under `missingVariableMode:'keep'`.
- 7a2dd61: fix(sdk): expand all system segments in the request JSON view on first-turn MainAgent requests, and add an SDK-mode placeholder notice in the Context tab
  
  - `DetailPanel`'s JSON view now auto-expands the full `system` array (every segment) for first-turn MainAgent requests, instead of only expanding `system[2]` on Preflight requests. This makes the SDK base prompt visible in SDK mode and keeps CLI behavior consistent.
  - The Context tab system-prompt section now shows a placeholder notice in SDK mode explaining that the full system prompt is unavailable (only a condensed 2-segment capture) and recommending TUI mode for the complete prompt.
