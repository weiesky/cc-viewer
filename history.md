# Changelog

## Unreleased

- fix(workspaces): Display original directory names, route non-ASCII paths through HTTP safely, and separate previously lossy project keys by full path. Keep stored task, queue and view identities aligned with the workspace. Transfer only unambiguous proxy choices and warn when review is needed. Legacy logs remain under their original keys.

- fix(web): Keep the DeepSeek whale below the waterline hidden during dives in Safari.

- fix(web): Start Bailing avatar clicks with the logo folding inward, show one random eye, then reveal the logo again. Keep resting and animated Bailing logos black in the light theme and blue with gradients in the dark theme.

- feat(web): Enlarge MainAgent avatars slightly on hover and replay the model animation once on click. Keep streaming animations running and respect reduced motion.

- fix(deps): Update WebSocket, ZIP, proxy and IM dependencies in the CLI and desktop app. Refresh Electron, DOMPurify, YAML parsing and the optional MCP dependency chain.

- fix(deps): Upgrade Pi to 1.12.0 in the CLI and Electron app for cross-spawn 7.1.2. Update proxy-addr, Vite, tar and shell-quote to address critical advisories in runtime and build dependencies.

- fix(stats): Stream session and proxy logs, verify appended records before reuse, and publish project statistics atomically. Route live updates to the viewed project and release preview data when the stats dialog closes.

- feat(web): Reveal all four Bailing ribbons counterclockwise along the inner circle in 384ms after the iris disappears. Keep each contour fixed. Keep all five eye patterns spinning during collapse and fade red to monochrome in 160ms. Keep completed avatars monochrome and respect reduced motion.

- feat(web): Give subagents six grayscale robot portraits with one-shot gestures, matching static task cards and role filters. Keep animal portraits for teammates.

- feat(web): Show an animated human portrait for missing or broken user photos and a robot for unrecognized models. Share the teammate entrance effects and respect reduced motion.

- feat(web): Redraw all 17 teammate avatars as animal portraits. Each pops up with a color-matched ripple, sparkles and a brief role-specific gesture. Respect reduced motion.

- fix(web+electron): Give workspace tab loading indicators a continuous circular track in the tab's status color.

- fix(web): Size standalone chat bubbles to the visible tool summary when a long command is truncated.

- feat(web): Animate chat loading and streaming avatars. Kimi returns to the K and juggles the blue dot twice between its crescent moon and winking face animations. Qwen closes and reopens its aperture, flexes six petals in sequence and spins into a star, returning to its ribbon between gestures. DeepSeek darts forward and resurfaces through a level waterline. GLM moves directly between the logo and each gesture. A dot bounces between code brackets, bars pulse in a waveform and three parallel strokes spring up in sequence with short fading trails. The diagonal pulse connects all three. DeepSeek and Qwen keep their brand colors throughout. Keep completed messages static and respect reduced motion.

- feat(web): Open CSV files in table mode by default, with a pinned header and row numbers. Search and line links highlight the matching record. Switch to source to edit the text or see the exact match. Terminal editor sessions still open in source mode.

- fix(server+web): Keep a consistent history boundary while sessions grow or rotate, recover the correct messages on late completion, and prevent gaps when paging across shards. Stream large v3 histories under backpressure and reconnect on an interrupted replay.

- perf(server): Reuse cold session replay, assemble recent main-agent details in one pass and release large payloads after delivery. Add opt-in worker execution and a read-only Rust snapshot index with a JavaScript fallback.

- fix(web): Avoid workspace-wide style recalculation when opening and scrolling Markdown files with many code blocks in long conversations.

- feat(server+web): Configure automatic compaction in the settings gear by percentage (default 90%) or token count (K). The server enforces the threshold for Claude Code SDK and PTY sessions. Resume interrupted work only after confirmed forced compaction. Manual and reminder-based compactions do not auto-resume.

- fix(web+electron): Keep the selected project visible when resizing or closing background tabs, preserve the network divider in narrow windows, and keep the first tab clear of the rounded workspace edge. Respect reduced motion for status indicators.

- fix(electron): Align the desktop menu and its dropdown with the left navigation rail. Reserve space for macOS window controls to the right of the menu.

- feat(web+electron): Use browser-style process tabs and a continuous chat surface with inset, rounded side panels and network request list, framed document previews and a floating role filter from the first live project in both Electron and the web app. Keep the active tab in view and the new workspace button accessible when the strip scrolls.

- feat(web+server): **PDF 文件直接预览** — 点击 .pdf 从「下载占位页」改为内嵌 pdf.js 预览：React.lazy 独立 chunk 按需加载（首屏零成本），主线程 + 离屏渲染双 worker，IntersectionObserver 视口懒渲染（离屏即释放 canvas 位图防 OOM），支持缩放/适应宽度/翻页与加载进度；随包携带 CJK CMap、standard-14 字体与 wasm 图像解码器（CCITT/JBIG2/JPEG2000/ICC），中文 PDF 与扫描件正常渲染；加密/损坏/超 10MB 的 PDF 显示明确提示并回退下载。服务端为 .mjs/.wasm/.bcmap/.pfb 资产补 MIME，使 pdf.js 的 module worker 与解码器通过浏览器校验。Coverage: `pdf-preview.test.js`, `pdf-preview-liveness.test.js`, `preview-kind.test.js`, `preview-wiring.test.js`, `server-http-extra.test.js`。

- fix(server+web): **IM 评审硬化（supervisor / teardown / 注入校验 / 断线检测）** — ① supervisor 改用稳定的 managed-set，状态轮询不再清空监管，死掉的 worker 能被正常重启；② 实例退出（Electron 关 tab / 第二个 ccv）只停自己 spawn 的 worker，不再 SIGTERM 共享的 adopted worker、也不误写用户停止墓碑；③ 对话记录在途占位的 `response:null` 不再抹掉上一轮最终回复；④ 手动注入 override 做白名单校验，仅传 target 的 override 改为按 override 自身会话/发送者校验（不再用陈旧 last 误过 allowlist），注入路由改为整段一次 UTF-8 解码（不再切碎多字节字符）；⑤ 钉钉 socket-churn 检测跨窗口 latch，持续抖动能真正触达 self-heal。Coverage: `im-supervisor.test.js`, `im-conversation-merge-guard.test.js`, `im-bridge-inject.test.js`, `dingtalk-adapter-deep.test.js`。

- fix(web): **IM 对话记录其他日志不展示修复（在途占位冲垮对话 / 系统消息 / 空 thinking）** — ① 弹窗加批量护栏（`isMergeBlockedForImHistory`，包 AppBase 的 `isMergeBlockedEntry`）：拦掉会把整段对话与最终回复冲掉的在途「delta 切片」占位，但放行「已知全量」的 checkpoint 占位（新会话首轮在途不再空白、abort 后不冻结）；② `renderSessions` 新增 `role:'system'` 分支，deferred-tools/agent-types 等系统提醒渲染为折叠备注行（此前整条被丢）；③ assistant 气泡统一传 `expandThinking` + `showThinkingSummaries`，空 thinking 不再在只读抽屉里渲染出会改全局设置的「Enable thinking summaries」可点按钮。Coverage: `im-conversation-merge-guard.test.js`, `im-conversation-composer.test.js`。

- fix(web): **IM 对话记录渲染助手最终回复** — 末轮回复（stop_reason end_turn）此前仅存在于 `session.response.body.content`（v2 conversation store 只记请求 wire，从不记录终止回复），弹窗只显示 thinking/工具 chip 而无正文；现末位 session 总是追加渲染该回复（text + 非空 thinking，隐藏 tool_use，不去重——response 从不在 messages 中，避免纯文本重复回复被误判隐藏）。Coverage: `im-conversation-lastreply.test.js`, `im-conversation-composer.test.js`。

- feat(web+server): **IM 对话记录新增手动注入口子 + 注入路由持久化（不依赖钉钉推送即可启动）+ 修复对话记录自 Pi 切换后停更** — 弹窗底部新增输入框：手动消息作为合成入站走完整 harness 链路（注入→agent→回复真实发到钉钉），便于日常使用与验证本地 harness；服务端新增 `POST /api/im/:platform/inject`（admin+同源守卫，主进程转发到 worker loopback）。core 记录最近一次授权入站路由到 `IM_<id>/im-last-inbound.json`，worker 重启、平台未推送任何消息时注入可复用持久化路由（**仍是同一会话**，后续真实入站也接进同一会话并覆盖持久化值），同时支持显式 target override。另修复 Pi worker turns 不再写入 v2 会话日志（卡在 11-26）：interceptor 在 CCV_IM_PLATFORM 门控下于日志副本盖 metadata.user_id + mainAgent，不碰出站字节与共享分类器。现有 IM worker 需重启一次载入修复。Coverage: `im-last-inbound.test.js`, `im-bridge-inject.test.js`, `api-im-inject.test.js`, `im-forward-inject.test.js`, `im-worker-v2-log.test.js`, `interceptor-core-mainagent.test.js`, `im-conversation-composer.test.js`, `im-inject-i18n.test.js`。

- fix(server): **IM 桥断线自愈（钉钉僵尸连接根治）** — 钉钉适配器关闭 SDK 有泄漏缺陷的 keepAlive（其泄漏 interval 可未捕获抛错杀死 worker），改为适配器自管 WS ping/pong 判活；core 新增 opt-in 传输自愈（只换 client，保留绑定/队列/在途回合，tick 退避 + 次数上限，耗尽置 exhausted），首连失败同样进入自愈；钉钉已开启。主进程新增常驻 supervisor（30s）：worker 死/卡死/自愈耗尽（且仍未恢复）即重启，冷却 60→120→300s；用户 Stop 写跨进程墓碑，任何实例的 supervisor 都不会复活；全部生命周期操作走 per-id 串行链；停 ccv 时随主进程停掉其管理的 worker。陈旧 client 入站经 gen 守卫整体丢弃。升级后需一次性手动重启现有 IM worker。Coverage: `im-selfheal.test.js`, `im-supervisor.test.js`, `dingtalk-adapter-deep.test.js`, `im-lock-gap.test.js`。

- fix(web): **.mjs/.cjs 按 JavaScript 渲染 + 代码配色切换为 VS Code Dark+ / GitHub Light** — 文件详情此前把 `.mjs`/`.cjs` 当纯文本（无语法高亮），现已归入 JavaScript（文件图标、整文件 diff、工具输出高亮映射同步补齐）。语法高亮调色板暗色主题改为 VS Code Dark+、亮色主题改为 GitHub Light，色值集中在 `global.css` 的 `--code-*` 变量（新增 `--code-name/--code-function/--code-type`),`FileContentView` 的 HighlightStyle 按调色板槽位对齐。Coverage: `file-types.test.js`。

## 1.9.51

- fix(web): **分屏 diff 不再逐行截断 + 两栏横向/纵向联动** — 之前分屏每行是独立的横向滚动容器（逐行截断、行下带灰色滚动条、左右各滚各的）；现左右两栏各是一个「整份文件」的连续横向滚动容器，长行溢出所在栏而不再逐行截断；两栏横向与纵向滚动按 1:1（钳制）联动，echo 检测改为按值识别的 WeakMap（取代会被异步 echo 绕过的定时布尔守卫）。「展开 N 行」bar 改为独立覆盖层：贯穿左右、跟随行垂直位置但忽略横向滚动，且修掉覆盖层自我裁剪导致第一屏之外的 bar 不可见的问题；hover bar 滚轮转发到左栏；行号 gutter 以 sticky + 分隔边固定。Coverage: `git-diff-view-mode-persist.test.js`。

- fix(web): **slash 命令气泡保留 prompt 参数** — 之前分类器只读 `<command-name>`、丢掉同块 `<command-args>`，`/review fix the bug` 只显示成 `/review`；现把同块 args 以单空格拼到命令名后（无冒号），缺省/纯空白 args 保持裸名，含 `<`/`>` 的 args 原样保留。自定义 skill 显示字面文本，内置命令保留本地化标签并附带 args；`/clear`、`/compact` 无 args，其 checkpoint/续写判定不受影响。Coverage: `content-filter-unit.test.js`。

- feat(web): **Git 变更面板点击压缩包改为打开压缩包预览** — 之前点 `.zip` 等落入 git 文本 diff 视图，只能显示「二进制文件（无法显示差异）」；现桌面端经 `opensInFileViewer` 白名单（新增 `archive`）走 `FileContentView` → `ArchivePreview`（条目树 + 可拖分隔条），移动端 Git diff 页对压缩包短路 `/api/git-diff` 拉取并复用同一 `FileContentView`。Coverage: `preview-kind.test.js`, `git-archive-preview.test.js`。

- feat(web): **压缩包预览的左右分栏支持拖拽调整宽度** — 条目树与详情之间新增竖向分隔条，左栏默认固定 280px、剩余归右侧；拖拽宽度持久化（`cc-viewer-archive-tree-width`，所有压缩包共用），窄屏（≤640px）维持上下布局且隐藏分隔条。新增词条 `ui.archive.resizeTree`（18 语言）。Coverage: `split-drag-calc.test.js`, `archive-preview-wiring.test.js`, `drag-drop-zones.test.js`。

- feat(web+server): **文件浏览器新增「解压到当前文件夹」右键菜单项（仅 .zip）** — 新增 `POST /api/extract-archive`,流式解压到压缩包所在目录,冲突整体中止不覆盖,防护 zip-slip/symlink/加密条目/zip bomb;中途失败自动清理本次已写文件。Coverage: `archive-extract.test.js`, `archive-extract-error.test.js`, `file-context-menu.test.js`, `file-context-menu-actions.test.js`, `file-browser-modal.test.js`, `new-ui-i18n.test.js`。

## 1.9.50

- docs(content): **工具概念文档同步 Claude Code 2.1.346** — 新增 17 个工具文档 × 18 语言（PowerShell、WaitForMcpServers、RefreshMcpTools、McpEvents、SearchSkills、SearchPlugins、propose_skills、ShowOnboardingRolePicker、ShareOnboardingGuide、SubagentHandback、OfferChromeSetup、DeferredToolPlaceholder、SendToProjectContext、set_goal、ArtifactData、ArtifactComments、ArtifactCheck），全部归入现有目录类目并配本地化 Activation 章节；8 个旧工具 Notes 加注（TaskOutput 已于 2.1.277 移除、ProposeGoal→set_goal、MCP 三件现名加 Tool 后缀、TodoWrite 默认被 Task* 取代、Glob/Grep 在 macOS/Linux/WSL 默认不内置）；`/api/concept` doc 校验与 tool-catalog 守卫正则同步放宽支持下划线（蛇形工具名 set_goal / propose_skills）。Coverage: `tool-catalog-concepts.test.js`, `tool-activation-concepts.test.js`, `api-team-routes.test.js`。

## 1.9.49

- refactor(web): **排队气泡普通消息不再打 `[对话]` 类型徽章** — 仅 UltraPlan 消息显示 `[UltraPlan]` 实心徽章，普通对话消息不显示类型标签；删除仅它使用的 `ui.chatInput.queueTypeChat` 词条与 `.queueBubbleTypeTagChat` 样式。Coverage: `queue-bubble-display.test.js`, `new-ui-i18n.test.js`。

- fix(web): **修复代理热切换在多工作区下的残留/错乱** — 关闭工作区回退（rebound）与启动重绑（launch-rebind）后，代理 chip 残留刚关闭工作区的值；首次进入/刷新时 chip 停留在全局默认而非当前工作区。现：rebound / launch-rebind 分支强制重载新工作区视图；`handleLiveProjectsChange` 在 bound 实例可寻址后精修为该会话值（PTY 退化为工作区 effective);`handleProxyProfileChange` 去掉 last-write-wins adopt，改为写后以服务端对当前视图的解析重取。代理加载收敛为统一入口 `_loadProxyProfiles`：同键去重（5s 轮询不重复发请求）、序号防乱序覆盖 boot 与全部切换路径，并新增 `componentDidUpdate` 的 `_maintainProxyView` 作为视图迁移的统一响应式兜底；删除死缓存 `_proxyActiveByInstance` 与无消费方的死 state `globalProxyActiveId`/`proxySessionScoped`。Coverage: `proxy-session-scope.test.js`。

## 1.9.48

- feat(web): **排队气泡展示优化** — UltraPlan 消息打 `[UltraPlan]` 实心徽章、普通消息打 `[对话]` 描边徽章；图片附件显示 22px 懒加载缩略图，hover（触屏点击）弹出原图小浮窗（加载失败降级为图片占位图标）；其他文件显示回形针图标 + 文件名 chip（tooltip 为完整路径，超 6 个附件由行内 `+k` 徽章收尾，tooltip 列出被收起的文件名）；可见文本剥离附件路径 token 与 UltraPlan 模板 wrapper（新增纯函数 `summarizeQueuedPromptForDisplay`，编辑链路保持字节无损）。新增词条 `ui.chatInput.queueTypeChat`。Coverage: `queue-bubble-display.test.js`, `queue-edit-draft.test.js`, `new-ui-i18n.test.js`, `queue-bubbles.test.js`, `queue-edit.test.js`。

- fix(server): **修复 SDK 代理热切换重启后偶现被改回旧代理（session-pick 被 reconcile 覆盖）** — 上一个修复把 session 选择持久化到 `session-pick.json`，但它 seed 进内存的绑定仍是 `seed` 血统，启动约 1.5s 后 profile.json 凭证迁移重写触发 `_loadProxyProfile` → reconcile，把它重对齐回工作区默认文件（active-profile.json）里的旧选择。现把 pick 在每次 reconcile 后钉（pin）为 `user` 血统，reconcile 永远不再触碰；无 pick 的工作区保留原有 seed 自愈语义。Coverage: `proxy-session-seed-reseed.test.js`, `proxy-session-registry.test.js`。

- feat(web): **「项目统计」改为全屏弹窗，入口迁移到圆环 token 统计 hover 弹窗右下角[历史累计]** — 汉堡菜单移除该项；原 400px 抽屉换成近全屏 Modal（宽 calc(100vw - 80px)、模糊蒙层、内容列 ≤1100px 居中、概览卡自适应换行）；入口挂在 `renderTokenStats` 弹窗底部（点击先关弹窗再开 Modal),state 与请求仍在 AppHeader;raw 视图暂不可达（已确认）。新增词条 `ui.projectStats.cumulative`。Coverage: `project-stats-fullscreen.test.js`, `modal-mask.test.js`, `new-ui-i18n.test.js`。

- style(web): **「设为全局默认」按钮挪到「角色分工」标题行右侧** — 由底部整行文字按钮 + 说明备注，改为标题行右端一个灰色小按钮，去掉备注文案（同时删除仅它使用的 `ui.proxy.globalDefaultHint` 词条）。Coverage: `proxy-session-scope.test.js`, `new-ui-i18n.test.js`。

## 1.9.47

- fix(server): **修复 SDK 代理热切换重启后被改回旧代理** — session 作用域的热切换此前只写内存、不落盘,重启后被工作区文件里的旧选择覆盖。现把 session 选择写到所属工作区的独立槽位 `session-pick.json`(不写全局默认、不碰工作区默认文件、不触发运行中会话的 reconcile,彻底隔离),重启后新会话从最后一次选择 seed;接口回执新增 `persisted` 字段,前端在未落盘时给提示。main-only 切换省略 roles 以保留已存分配。Coverage: `api-proxy-profiles-scope.test.js`, `proxy-session-registry.test.js`, `sdk-session-proxy-binding.test.js`, `interceptor-profile.test.js`。

- fix(web): **排队重新编辑 review 修复** — ①引用块重复：保存时 `draft.quote` 用解析时快照，用户编辑/删除引用行后保存会把旧快照重新注入导致重复/复活，改为保存时从编辑后文本现场重推导；②「重新编辑」弹窗内删除当前选中的自定义专家后再保存仍用旧模板快照，改为该专家被编辑过则取其当前内容（已删除或逐字节相同才用快照，逻辑下沉为纯函数 `resolveCustomTemplateContent`);③弹窗 UX:IME 输入中按 ESC 被误关弹窗丢草稿（改 `keyboard=false` + 弹窗体自处理 ESC 带输入法守卫）、关闭动画期间 UltraPlan 内容闪成空编辑器（用 ref 记住最后非空 parsed)、点击遮罩误丢草稿（`maskClosable=false`);④SDK 实例键路由测试此前误用不存在的 `getActiveInstanceKey`（实为 cwd 路由），改用 `__listSessionsForTests()` 精确命中 instanceKey 分支。Coverage: `queue-edit-draft.test.js`, `sdk-manager-queue-edit.test.js`。

- fix(web): **修复压缩水位虚线「还差很远就显示」（如 23% 用量就在 ~70% 处亮线）** — 血条显示 percent 用客户端校准窗口（如 1M）作分母，而虚线的可见门控与位置却用服务器推送的 `context_window_size`（裸 `claude-*`→200K、kimi→256K）作分母，三参跨口径导致 `current ≥ watermark − 0.1×max` 在真实 23% 就成立。现 `computeContextUsage` 一并返回精确校准窗口，AppHeader 传下 `contextMaxTokens`，新增 `resolveWatermarkLine` 用**同一条启用规则 + 同一个窗口**统一推导门控与位置（SDK 模式用 bar.maxTokens，PTY/fallback 用校准窗口），仅当用量真正进入阈值前最后 10% 才显示。Coverage: `context-compaction.test.js`, `helpers-unit-a.test.js`, `context-compaction-wiring.test.js`。

- feat(web+server): **排队 prompt 支持「重新编辑」（hover 铅笔按钮 + 弹窗原位更新）** — 每条排队气泡在 × 前新增 hover 才显示的铅笔按钮（触屏常驻），点击弹出编辑窗：普通 prompt 给大 textarea + 可增删附件 chip，UltraPlan prompt 复用共享 tab 编辑器（UltraplanPanel 专家切换）内嵌弹窗。新增 `queue-edit` WS 动词在 PTY（`chat-queue.update`）与 SDK（`sdk-manager.updateQueued`）双后端原位更新文本——保留 FIFO 位置/id/ts，按入队口径再消毒限长、拒绝 dispatch 槽位，拒绝时回 `queue-edit-rejected` 定向 ack。队列只存拍平文本，故新增纯模块 `queueEditDraft` 把附件路径 token 解析回 chip、并还原 UltraPlan 的 variant/prompt/files（字节保留自定义专家模板快照，专家被删/改也不影响保存），保存时复用入队同款 `composeOutgoingText`/`buildLocalUltraplan` 做字节级往返。已知限制：附件 `isDir` 不可恢复（还原为文件 chip）；UltraPlan `none`/手写 wrapper/seedPlan 前缀无法识别时回退为纯文本（无损）；PTY 模式 UltraPlan 本不入队，tab 编辑主要见于 SDK 模式。Coverage: `chat-queue-edit.test.js`, `sdk-manager-queue-edit.test.js`, `branch-server.test.js`, `queue-edit-draft.test.js`, `queue-edit.test.js`, `queue-bubbles.test.js`, `new-ui-i18n.test.js`。

- fix(web): **修复编辑弹窗内删除附件/图片无效** — 删除 chip 的桌面端确认气泡（antd `Popconfirm`，默认 zIndex 1060）被 1100 的编辑弹窗盖住，点击 × 看不到确认等同删除失效；移动端 `Modal.confirm`（1200）不受影响。给 `ConfirmRemoveButton` 与内嵌 `UltraplanPanel` 增加可选 zIndex 透传（默认 undefined，不影响其它宿主），编辑弹窗内统一抬到 1200（高于弹窗、低于 lightbox 1300）。Coverage: `queue-edit.test.js`。

- fix(server): **修复 turn-scope 同名工作区跨目录共享 bucket（case①）——/a/work bound + /b/work foreign 不再互相串亮** — producer 改用 cwd 区分（normalizeProducerScope / scopeKeyForEntry / _resolveScopeForHookPayload 比较 producer cwd 与 bound cwd）：foreign producer（cwd 不同）保留 project+instance 而非折叠到共享 '' 单例，busy probe 据此分开两个 tab 的运行状态，foreign 工作区 tab 圆点不再与 bound 工作区互相串亮；工作区 close-reaper 也传 cwd，关闭 foreign 同名实例时清 `work\0inst` 而非误清 bound '' bucket。单工作区行为 byte-identical（bound MAIN cwd 相同仍折叠到 legacy '' 单例）。busy probe 的 rebind-residue 扫描只匹配 bound 工作区自己 live 实例的 bucket（避免 foreign 反向串亮）——代价是 rebound 工作区自己的裸名 project-level 残留 bucket 短暂 under-report（读到 idle，直到该 turn 结束）。已知限制（后续）：bound 同 cwd twin（cwd 相同仅 instanceKey 不同）仍共享 '' bucket（区分会把 bound MAIN 移出单例破坏 legacy reader，且无 PTY primary resolver）；live 广播交叉点亮（bound viewer 无 instance stamp、bound 帧无 instance）需要 broadcast-core 加 bound-primary stamp；cwd 比较是词法级（resolve+去尾斜杠），symlink/alias 的 bound cwd（如 macOS /tmp↔/private/tmp）可能首轮误判 MAIN 为 foreign（Stop 后 sid pin 自愈）；chat-queue 读 probe 的 anchor 按名 fallback 取首个 live 同名记录（无 instance 窗口可能命中 foreign；mutation 消费者 queue-suppress clear 已改用 exact-only cwd hint 规避）。Coverage: `scope-router.test.js`, `live-processes-busy.test.js`, `hook-instance-resolve.test.js`, `live-processes-close.test.js`, `pty-session-resolve.test.js`, `compact-inject-wiring.test.js`。

- fix(server): **修复 turn-scope START/STOP 键错位（bug②）——同名同 cwd 双实例首轮可能留下永久 active bucket / 永久 spinner** — Stop hook 路由把 payload 的 sessionId 传入 turn-active 清理，清理在保留原 resolver-scope 兜底后，按 `_turnSessionIdByScope`（START 时写入的 tag）做 tag 扫描，清掉该 session 点亮的所有 bucket（方案 A）；UserPromptSubmit 与 Stop 两个 hook 转发 PTY 注入的 `CCVIEWER_INSTANCE_KEY`，resolver 在校验「shape 合法 + 存在 live 记录且归一化 cwd 一致」后才采用它，让同名同 cwd 双实例首轮 resolve 到实例级而非 project-level 兜底（方案 C）；工作区 close-reaper 在只清 project-level key 之外，再清被杀实例自己的 instance bucket（并守卫 bound twin 不误清 survivor 共享的 '' bucket）；web 中断（Stop 按钮 / queue-suppress）携带当前 turn 的 sessionId，使其 tag 扫描也能清掉 project-level 视图 scope 会错过的实例键 START bucket（interrupt 不触发 Stop hook），且 turnSessionId 在视图/工作区重置、turn_active 帧 sid 迟到（重连/刷新）时也能正确刷新。bound 同名同 cwd 双实例仍共享 '' bucket（case②，cwd 无法区分，随上面 case① 一起记为已知限制）。已知限制：静默死亡的进程（无 Stop hook、未经显式 close/stop）仍可能留下 active bucket。Coverage: `turn-active-forward.test.js`, `hook-instance-resolve.test.js`, `pty-session-resolve.test.js`, `api-events-gap.test.js`, `live-processes-close.test.js`, `task-bridge.test.js`, `turn-end-bridge.test.js`, `turn-active-gating.test.js`, `compact-inject-wiring.test.js`。

- feat(web+server): **工作区 tab 圆点变成三态状态指示（运行中旋转弧 > 当前蓝点 > 隐藏灰点）** — 顶部多工作区 tab 的恒蓝圆点此前不承载任何信息；现按互斥优先级显示：工作区有未完成请求时圆点替换为旋转弧 ring（当前 tab 主色、后台 tab 灰色），否则当前查看 tab 显示主色实心点、隐藏（未激活）tab 显示灰色实心点。`GET /api/live-processes` 逐行新增 `busy` 布尔（服务端只读探测 interceptor 的 turn/streaming scope bucket + SDK 的 getTurnGate，不建 bucket、不落盘），前端沿用既有 5s 轮询，不新增订阅通道；仅抽象运行状态布尔，不感知内容。已知限制：服务端 turn-scope 按名折叠共享 bound bucket，同名工作区会互相串亮，进程静默死亡可能留下 active bucket（实例键变体仅在整个工作区停止时清除，不一定在下次 turn 完成时清除）——服务端核心生命周期问题，后续单独修。Coverage: `live-processes-busy.test.js`, `resume-sessions-map.test.js`, `project-tab-status-dot.test.js`, `new-ui-i18n.test.js`。

## 1.9.46

- feat(server): **排队中的 prompt 跨「服务端重启」持久化** — Claude 忙时回车排队的消息（PTY `chat-queue` 与 SDK `sdk-manager` 两种模式）此前只存于进程内存，服务端一重启即丢；现把队列原子落盘到 `LOG_DIR`（按进程 pid 分文件、重启后死 pid 认领），重启后以「重启恢复」气泡 parked 恢复——可见但绝不自动发送（PTY `instanceKey` 重启后必失效，自动发会进入该项目当前的全新会话），由用户点「立即追加」（重锚定到当前视图，同 basename 工作区按绝对 cwd 校验防串发）或「移除」。主动停止进程/关闭 SDK 工作区删除落盘文件；自重启/更新经 restart-intent 标记保留；切换会话/工作区保留恢复项（客户端重启后的自动重载也会发 queue-clear，无法与真切换区分）。崩溃落在「已发出未回车」窗口的项标记为「可能已发送」变体。条目经校验+再消毒，入队限长（与落盘上限一致），50 条上限 + 24h TTL 淘汰。Coverage: `queue-store.test.js`, `chat-queue.test.js`, `sdk-manager-query.test.js`, `chat-queue-inject-command.test.js`, `queue-bubbles.test.js`, `optimistic-queue-chat.test.js`, `new-ui-i18n.test.js`。

- feat(web): **定时任务入口移至输入框/终端工具栏并换闹钟图标** — 定时任务按钮从左侧栏移到输入框底部工具栏（「用户 Prompt 导航」与「清空上下文」之间），--terminal PTY 打开时由终端工具栏在 UltraPlan 与清空上下文之间承载同款入口，侧栏保留兜底（移动端不变）；图标由时钟描边换成实心闹钟。按钮保留 hover/click 弹出的待执行任务列表与倒计时，无待办时仍不渲染。Coverage: `schedule-nav-button.test.js`。

- feat(web): **日志管理「概览」列图片引用显示为 SVG 图标占位 + 悬浮浮窗直接渲染缩略图** — 概览单元格对识别出的上传图片引用（引号/裸路径 `/tmp/cc-viewer-uploads/…`、`[Image: source: …]`）显示 bare currentColor 内联 SVG 图标占位（不带文字，跟随皮肤文字色），不再露出原始路径；悬浮 Popover 内按图片引用分段直接渲染缩略图（≤160px，点击图片在弹窗之上放大），仅含图片的单条概览也提供浮窗；图片文件缺失时同样回退为该图标占位。「用户 Prompt」弹窗的原文模式与上下文模式同步把图片引用渲染为可点击放大的缩略图（≤180px，共享 ChatImage，缺失回退图标占位；Text 模式按需求忽略）。「用户 Prompt 导航」此前把图片标记整段删除（图片类型被隐藏），现保留为单字符哨兵并在导航列表渲染为仅 SVG 图标占位（不带「图片」文字），图标随皮肤/hover 颜色。已知限制：概览文本服务端截断至 100 字符，路径被截断（扩展名不完整）的引用无法识别、保留原文。Coverage: `log-preview-images.test.js`, `user-prompts-modal-images.test.js`, `prompt-nav-images.test.js`, `promptNav.test.js`, `promptFullIndex.test.js`, `user-image-refs.test.js`, `log-management-i18n.test.js`, `user-markdown.test.js`。
- fix(server+web): **日志管理「概览」提炼剔除 harness chrome 标签块、保留标签外正文与用户 HTML 示例** — 概览列此前在 array content 路径不剥标签，用户正文后紧跟 `<system-reminder>…</system-reminder>` 时整条带标签文本进入 100 字符截断、显示成 `…<syst`；现提炼改为「先剥标签再判定」，成对的 harness chrome 标签（system-reminder、command 包装、teammate/task 通知、compaction 摘要、deferred-tools 列表等）内部不展示、标签外正文保留，严格配对（未闭合/自闭合不剥），剥空则跳过该条；用户正文里的 `<div>x</div>` 等 HTML/JSX 示例保留。提炼逻辑收敛为共享 `@ccv/core/system-tags` 原语（`stripPairedTags`/`stripHarnessTags`/`stripLeadingPairedTags`/`stripLeadingHarnessTags`），前端分类器、服务端预览提炼与两处头部剥离统一复用；头部剥离限定 chrome，用户以 `<task>…</task>`/`<context>…</context>` 开头的真实 spawn prompt 不再被误剥导致 join 失配与并行子会话合并。已知限制：prompts.jsonl 中被 100 字符截断在标签中间的历史行无法追溯修复。Coverage: `system-tags.test.js`, `user-prompt-extract.test.js`, `activeAgents.test.js`, `content-filter-unit.test.js`, `v2-core.test.js`。
- feat(web): **Git 文件 diff 新增左右分屏模式 + 未修改行折叠 + 中线分割（桌面端）** — Git 变更全文件 diff 顶栏新增「统一/分屏」切换；分屏为 GitHub 风格左右双栏（旧左新右 + 行内词级高亮 + 中线分割）。选择持久化为个人偏好（`diffViewMode`）；`ccv --sdk` 且未选择时默认分屏。两种模式下超长未修改连续行默认折叠为可点击「展开 N 行」条（单向展开，留 3 行上下文）。移动端保持单栏。Coverage: `split-diff.test.js, git-diff-view-mode-persist.test.js, new-ui-i18n.test.js`。
- fix(web): **对话中点击 HTML 文件改用 HTML 预览（与文件浏览器一致）** — 对话里命中的 `.html/.htm` 此前被强制塞进通用文本查看器；现按类型分发到沙箱 iframe 预览（`HtmlPreviewModal`），桌面端在 ChatView 点击链路补齐 `getPreviewKind(...) === 'html'` 分支，移动端在 MobileFileExplorer 渲染期统一分发（覆盖聊天与文件树两条入口），其余文件类型维持既有分发不变。Coverage: `chat-html-preview.test.js`。
- style(web): **活跃代理卡片标题精简为「活跃 SubAgent」+ 计数改为 `(N)`** — 顶栏浮动卡片标题去掉「/ Teammate」后缀，计数由「N 个代理」改为 `(N)`，新增 `ui.activeAgents.titleShort` 全语言词条（`ui.activeAgents.title` 保留作 aria-label）。

- style(web): **激活工作区 tab 的 × hover 改蓝色系** — 多工作区下被激活（主色蓝底）tab 的关闭按钮 hover 由灰底 `--border-light` 换成 `--color-primary-bg-medium` 实底 + `--color-primary-light` 亮蓝字，与普通 tab 的灰底 hover 区分开；暗色主题下用亮蓝 token 保证对比度。

- style(web): **新建工作区弹窗对齐其他弹窗** — 弹窗面板由磨砂玻璃改为纯色 `--bg-elevated`(light 白 / dark 黑，对齐 antd `colorBgElevated` 的其他弹窗），磨砂效果移到蒙层（`backdrop-filter` 模糊 + 半透明暗底），仅作用于该弹窗专用类，不影响其他弹窗默认蒙层。

## 1.9.45

- fix(web): **切工作区时 URL 会话锚点及时更新（前置写入 + 与 pin 解耦）** — `#/<sessionId>` 不再等「pin 变化」才写：warm 切换与冷加载 cache 命中在渲染提交的同一拍从 `mainAgentSessions` 同步解析目标会话并写入（不再被恢复阻塞）；纯冷加载在 load_end 提交时无条件写；boot、实时新会话边界、detach/边界释放、workspace 重置、pin hydrate 采纳等场景由 componentDidUpdate 兜底（只依赖当前渲染视图的目标会话，不依赖 pin 推进）。空会话视图清除锚点而非保留旧链接（attach 锚点在空提交时保留）；`tmp-*` 占位 id 按会话稳定 id 绑定，杜绝跨会话误改写。Coverage: `deep-link-hash-sync.test.js`, `session-manager.test.js`。

- feat(web): **大历史会话折叠早期 + 一次性展开 + 完整 user prompt 导航** — 首次进入超 1000 条时只保留最新 1000 条、早期折叠进顶部「查看更多对话」（点击一次性分帧展开，展开后不再折叠）；折叠锚点在初始化时钉死，后续流式追加不占用名额、不再裁掉顶部。user prompt 导航改为覆盖当前会话全量（含折叠区），点击折叠区 prompt 先展开再锚定到该条；移动端 prompt 列表同步可点击锚定。顺带修复：「加载更早」展开量此前在每个流式 tick 被重置、shard prepend 的扩窗被同 commit 抹掉。Coverage: `chat-load-more-window-guard.test.js`, `promptFullIndex.test.js`。

- fix(server+web): **冷加载窗口起点 checkpoint 补齐逐消息时间戳，修复折叠区 prompt 导航时间全相同/锚到第一条** — 冷窗口从一条携带整段折叠前缀的 checkpoint 开始，其消息无逐条 `_timestamp`，客户端把这些位置全打成 checkpoint 自身 ts（整个折叠区撞成会话第一条 user prompt 的 ts），导航点折叠区任意 prompt 都锚到第一条。服务端在 limit 裁剪后重放窗口前 entry，把位置级 `_tsSeed`/`_generatedTsSeed` 附到窗口首条 mainAgent checkpoint，仅聊天冷加载（/events）开启，导出/上传字节不变。三条数据通路均覆盖：v1 legacy splice 进原始行；v2 wire 直接在 promotion/有机窗口起点 checkpoint 对象上挂字段；默认开启的 v3 wire 由 leader journal 重放同一时间线、挂在窗口首条 mainAgent row、客户端 v3 assembler 透传到组装 entry。客户端把 seed 灌入位置累加器、对已有 ts 的消息只兜底不覆盖、stable id 对齐 seed 起点，并作废旧版移动端缓存（entryCache v2）。seed 口径与客户端严格对齐：teammate/sub 不计入、/clear 按 writer boundary 重置、/compact 截断不重置、replace-tail 不重置，任一 main 条目无法确定位置数（缺 count/parse 失败/孤儿）时宁缺勿错整段不给 seed。Coverage: `checkpoint-ts.test.js`, `log-stream-checkpoint-ts.test.js`, `v2-checkpoint-ts-seed.test.js`, `v2-meta-rows-seed.test.js`, `v2-boundary-seed.test.js`, `v3-assembler-seed.test.js`, `checkpoint-ts-replay-parity.test.js`。

- feat(server+web): **URL 锚定到具体会话(deep-link)** — 地址栏随会话切换写成 `#/<sessionId>`(replaceState,不刷页不堆历史),打开该链接即锚定到对应会话;`#/<projectName>` 命中该项目 startTs 最新的会话(同名多会话取最新)。新会话未生成 sessionId 时用 `#/tmp-<rand>` 占位,经 localStorage 映射在首个 turn 拿到真 id 后转正。锚定为只读查看(不注入 resume、不误导向当前会话打字、不死项目自动 detach),且**跟随最新**(锚定的会话已不是最新时自动释放回 follow-latest)。新增只读路由 `GET /api/resolve-session`(`?sid=` 跨项目定位所属项目、`?project=` 解析到最新会话),同源闸门。Coverage: `resolve-session.test.js`, `deep-link.test.js`。

- refactor(server+web): **收敛 sessionId 术语(纯内部改名,不改行为/线上格式)** — 服务端:`listSessionIds`→`listSessionDirNames`(它返回的是目录名非会话 id)、`parseV2Ref().sessionId`→`.dirName`、各目录名局部变量 `sid`→`dirName`(session-list/stats-worker/log-zip/convert/verify/resume-list),让「磁盘目录名」与「wire 会话 UUID」不再混用同名;客户端:ts 基 pin 身份从 wire sessionId 命名空间剥离——`vm.currentSessionId`→`currentStableId`、`entry._sessionId`→`_stableId`、`pinnedSessionTs`→`pinnedStableId`,两种身份空间(wire UUID vs ts stableId)显式区分。wire/API/磁盘字段(`meta.sessionId`、`?sid`、SSE `sessionId`、`shard.sid`、`pinnedSessionId`、`sessionUuid`、`v2:<project>/<dirToken>`)一律不动。Coverage: `v2-convert.test.js`, `v2-adapter.test.js`, `session-manager.test.js`, `response-thinking.test.js`。

- fix(server+web): **工作区切换不再把被启动工作区的整段历史灌进别的项目/实例/会话视图** — launch 的 load 帧广播按 scope 收口（只发给被启动项目的 project 级 viewer，剔除外部项目、instance-stamped sibling 视图与 sid-attach 会话视图），收件人在首个源扫描 await 前一次性拷贝取定；同 cwd forceNew(SDK「+1」与 PTY「New Session」）统一按 sibling 处理、不重放历史；`load_start/load_end` 帧携带 `project` 身份，客户端据此校验并保护 tap channel 的 shard 游标；`workspace_started` 只重置受影响视图（bound 与被启动项目的 project 级视图），外部视图保持不动，stamp 失效的 bound 视图自行冷重连（按连接时记录的 stamp 判定，修复启动响应先于帧到达时 bound 视图永久空白；重连强制冷路径以避开 warm 复用旧 stamp 连接）；`_hydratePin` 仅在 bound 视图执行，杜绝外部视图把外部会话 id 写进新项目 pin 文件。Coverage: `api-workspaces-launch-scope.test.js`, `view-router.test.js`, `sse-attach-buffer.test.js`, `workspace-launch-crosstalk.test.js`, `live-processes-refresh.test.js`。

- docs: **工作区文档更名为 `docs/workspaces.md` 并补 `workspaces/stop` 章节** — 原 `docs/workspace-create.md`(+`.zh.md`）更名（内容不再局限于 create)，新增 `POST /api/workspaces/stop` 完整章节：空 body=关闭全部（web「返回工作区列表」)、`{project, instanceKey}`=精确关闭，含请求/响应字段表、`killedActive`/`rebound` 语义、409 歧义 + `candidates`、404 not-found、400 bad-json，admin+同源闸门说明；README 各语言版与 history 入口链接同步指向新文档名。Coverage: `api-workspaces.test.js`, `branch-routes-workspaces.test.js`, `live-processes-close.test.js`。

- docs/test: **脱敏 CCV_BASE_URL 示例域名** — 文档、代码注释与测试 fixture 中的示例公网地址由内部域名（含公司标识的 host + 路径前缀）统一替换为中性占位 `sandbox-office.example.com` / `/proxy/...`，避免文档透露公司身份标识。Coverage: `base-url-lib.test.js`, `api-base-url.test.js`, `server-base-url-startup.test.js`, `base-path-lib.test.js`, `auth-lib.test.js`, `plugin-mount-prefixes.test.js`, `server-cli-mode.test.js`。

- test(server): point workspaceClaudePath at process.execPath in spawn-once create tests（仅测试提交，无用户可见变化）

## 1.9.44

- feat(server): **工作区基准目录可在全局设置中配置 + `workspaces/stop` 支持精确关闭单个工作区** — 全局设置新增「默认工作区启动路径」（`workspacesRoot` 偏好，机器全局、持久化到 `preferences.json`）：`POST /api/workspaces/create` 的基准优先级变为 `CCV_WORKSPACES_ROOT` 环境变量 > `workspacesRoot` 偏好 > 默认 `~/cc-viewer-workspaces`，覆盖值必须已存在且通过与环境变量相同的安全校验（非文件系统根/敏感目录），写入后失效记忆化基准使下次 create 生效；非 admin 不可设置，GET/POST 回显对非 admin 剥离。`POST /api/workspaces/stop` 现接受可选 `{ project, instanceKey }` 请求体以**精确关闭匹配的工作区进程**（修复此前该接口关闭全部工作区的 BUG，复用 live-processes 关闭 + 存活者 rebind 机制，含多实例歧义 409、未知 404），空请求体保持原「关闭全部」语义不变（前端「返回工作区列表」仍依赖），接口同时补齐 admin + 同源闸门。文档:`docs/workspaces.md`(+`.zh.md`)。Coverage: `api-workspaces.test.js`, `branch-routes-workspaces.test.js`, `workspace-create-lib.test.js`, `api-preferences.test.js`, `live-processes-close.test.js`。

## 1.9.43

- feat(cli): **新增 `--cwd <dir>` 启动选项** — 在指定目录启动 ccv（目录不存在时自动递归创建），等效于 `mkdir -p <dir> && cd <dir> && ccv`；支持 `~` 与 `~/` 展开，扫描在 `--` 屏障前停止（不窃取 `ccv run -- <tool>` 自己的 `--cwd`），已有目录权限不被修改，路径已存在但不是目录或为文件系统根时给出明确报错。Coverage: `cli-cwd.test.js`。

- feat(server): **外部 assistant 文本订阅端点 `GET /api/external/assistant-stream`** — 新增独立 SSE 接口，供第三方实时订阅指定 session（`?session=<uuid>`）或指定 project（`?project=<name>`）的 mainAgent assistant 文本。连接后先补发历史（含冻结分片 `parts/<N>/`），再以 `event: text` + `data: {"text":"..."}` 推送新完成轮次；只提取 `type:"text"` 块，teammate 与 subagent 轮次排除。接口独立于 `/events` 与 `deps.clients`；认证沿用全局 decideAuth，并对跨源浏览器请求强制 token。文档：`docs/assistant-stream.md`（+`.zh.md`）。Coverage: `v2-assistant-text.test.js`, `v2-live-feed-item-listeners.test.js`, `external-assistant-stream.test.js`, `external-assistant-stream-e2e.test.js`。

- fix(server): **关闭旧工作区端点的敏感目录注册绕过 + assistant-stream 生命周期加固** — `POST /api/workspaces/launch` 与 `/api/workspaces/add` 现在拒绝注册敏感目录（`~`、`~/.ssh`、指向 `/` 的 symlink、受保护路径的祖先等），与新 `/api/workspaces/create` 同一道校验（共享 `lib/workspace-create.js` 的 base 无关 `prepareExistingWorkspaceDir()`）；注册即成为 file-API allowlist root，其 project 豁免原本会让 denylist 拦截的密钥被读出，拒绝返回 `403 sensitive_rejected`/`root_rejected`。`GET /api/external/assistant-stream` 历史回放增加总字节预算（64 MB），超预算即停并提示改用 `?session=` 收窄；feed 监听器摘除改为防御式（判空 + 挂载后复查），避免同步窗口内未来插入 `await` 时泄漏。`MAX_WORKSPACES` 增加测试 seam。文档更正 remote-prompt 认证前奏错误形态与 PTY 瞬时写失败语义；各翻译版 README 对齐条目段落风格。Coverage: `workspace-create-lib.test.js`, `api-workspace-create.test.js`, `external-assistant-stream.test.js`。

- feat(server): **外部 Prompt 注入端点 `POST /api/remote-prompt`** — 新增 HTTP 接口：外部调用方可按 `project` / `sessionId` / `instanceKey` 向本进程管理的运行中会话写入 Prompt；`btw`（默认）排队、turn 边界投递，`force` 立即打断插入（尽力而为）。认证沿用现有 token/cookie + 管理员 + 同源守卫；目标解析优先级 instanceKey > sessionId > project，PTY 仅注入 `claude` 行并钉住 instanceKey，SDK 走 sendUserMessage/forceSendUserMessage。Pi/IM detached worker 暂不支持。文档：`docs/remote-prompt.md`（+`.zh.md`）。Coverage: `remote-prompt.test.js`, `api-remote-prompt.test.js`, `api-remote-prompt-sdk.test.js`, `api-remote-prompt-http.test.js`。

- feat(server): **新增 `POST /api/workspaces/create` 创建工作区端点** — `ccv --cwd` 的 HTTP 镜像：传 `{ projectName }` 即在工作区基准目录下创建该文件夹、注册并以其为 cwd spawn 子进程（create+open：绑定项目并广播 `workspace_started`，与在已存在目录上 `POST /api/workspaces/launch` 一致）。基准为专用 `CCV_WORKSPACES_ROOT`(默认 `~/cc-viewer-workspaces`)，启动时快照校验；`projectName` 为严格单段名（拒绝路径/分隔符/遍历/前导 `.`/`~`/Windows 保留名），canonical 目标必须落在基准内且不触碰敏感前缀（`~/.ssh` 等，含祖先方向，防击穿 file-API denylist)。幂等：重复创建复用而非重复 spawn；`registerWorkspace` 上限 50(409 `workspace_limit`)。文档:`docs/workspaces.md`(+`.zh.md`)。Coverage: `workspace-create-lib.test.js`, `api-workspace-create.test.js`, `api-workspace-create-http.test.js`。

## 1.9.42

- feat(web+server): **IM 设置面板在生效代理配置为 Claude 官方登录时常显警告** — IM worker 运行在 Pi 上，无法使用 Claude 官方登录（OAuth/Default）。当生效代理配置为 Default / 不存在 / 缺 baseURL 时，设置面板顶部显示警告，引导用户在「高级设置 → 选择大模型」选择带 baseURL 的自定义代理配置。判定由服务端 `GET /api/im/:platform/status` 的 `proxyProfile` 字段给出（与 worker 启动门禁同源），前端轮询展示。Coverage: `pi-models.test.js`, `im-status-proxy-profile.test.js`, `im-proxy-profile-warn.test.js`。

- fix(im): **IM 启动状态剥离偏好为内存运行态** — IM 平台的 `enabled` 不再写入 preferences.json，启停改为跟随主 ccv 进程的内存运行态（im-process-manager 的 runtime map），第二个终端启动 ccv 不会再把你在别处停掉的 IM 重新拉起。主进程启动不再按存储的 enabled 自动拉起 worker（reconcile 改为「认养存活的 detached worker、绝不新拉」）；status 路由从运行态合成 `enabled`，设置开关/状态徽标/标签栏行为不变；worker 的 bridge 不再以 `cfg.enabled` 为门（被 spawn 即启用信号）。其余配置项（凭证/白名单/代理 profile/usage footer 等）仍留偏好不受影响。Coverage: `im-process-manager.test.js`, `im-routes-gap.test.js`, `api-im.test.js`, `branch-lib-im-process-manager.test.js`, `*-config.test.js`, `dingtalk-bridge.test.js`, `branch-lib-im-bridge-core.test.js`。

- feat(server): **IM worker（钉钉/飞书/企微/Discord）harness 由 Claude Code 切换为 Pi** — 改用进程内 Pi SDK（`@earendil-works/pi-coding-agent@1.7.0`，精确锁版）。移除 `--im-pty` 形态（PTY worker、interceptor 逐字旁路、sdk-manager IM 分支、im-permissions 一并删除），`--im`/`--im-sdk` 现启动 Pi 会话。回合边界改用 Pi 原生 `agent_settled` 事件、逐字流改用 `text_delta`，替代原启发式空闲轮询与 SSE 旁路。fail-closed 的 Pi guard 把小写工具名归一化到既有 `evaluateImDeny` 规则（未知工具默认拒；codemode/tool_search/powershell/危险 MCP 模式拦截），guard 未加载即拒绝启动。凭据进程隔离：models.json 只写占位 key、worker 内经回环代理由 vault 注入真 key，明文 key 不落盘也不进 agent 进程。IM worker 需配置非 Default 的自定义代理 profile（不支持 Claude 官方登录 OAuth）。要求 Node ≥ 22.19。Coverage: `pi-guard.test.js`, `pi-harness.test.js`, `pi-models.test.js`, `pi-loopback-e2e.test.js`, `interceptor-loopback-bypass.test.js`, `im-bridge-core.test.js`, `im-bridge-core-deep.test.js`, `branch-lib-im-bridge-core.test.js`, `dingtalk-bridge.test.js`, `feishu-bridge.test.js`, `wecom-bridge.test.js`, `discord-bridge.test.js`, `cli-modes.test.js`, `branch-cli.test.js`, `compact-inject-wiring.test.js`, `pty-manager-gap.test.js`, `sdk-manager-query.test.js`, `sdk-unattended.test.js`。

- feat(im): **Pi 回复用量/费用脚注** — 新增默认关闭的平台开关「用量与费用脚注」（设置面板可开）：回合结束在回复尾部追加 `· 12.3k in / 1.2k out · $0.043`（模型无定价时省略金额），覆盖 4 平台全部回复路径（流式卡/普通卡/纯文本）。统计为 harness 回合开始快照、`agent_settled` 结算的差值。Coverage: `pi-harness.test.js`, `im-bridge-core(-deep).test.js`, `*-config.test.js`, `im-usage-footer-i18n.test.js`。

- feat(im): **Pi 自动压缩 IM 定制模板** — 通过 `session_before_compact` 扩展用 IM 模板生成压缩摘要（保留 ⟦im:id:sender⟧ 发送者标记、用户指令与未决事项）；失败/超长/中止时显式回退 Pi 默认摘要。harness 新增 `bindExtensions` 启动绑定（扩展激活的前提）。Coverage: `pi-compact.test.js`, `pi-harness.test.js`。

- feat(im): **Pi MCP 运维白名单** — 从 `LOG_DIR/im-mcp.json` 加载 MCP 服务器（stdio/https）：配置经 sanitize（拒 `!` 前缀 shell 值、非 loopback 的 http、字面值密钥），密钥经凭据库内存注入，强制 `direct` 曝光并禁用 codemode；im-deny 写保护该文件，MCP 工具按服务器白名单过滤 + 路径类输入复用 deny 规则，resource 工具显式禁用。Coverage: `pi-mcp.test.js`, `pi-guard.test.js`, `im-deny.test.js`。

- fix(server): **IM deny 层加固 + worker env 净化 + Pi 流式文本修复（Phase 3）** — 收尾 Pi IM harness 的 deny 层缺口与两处残余。deny 层（F4–F8）：注入前校验 vault 解密的 MCP 密钥值（前导 `!` 或 `$` 引用会被 Pi 重解释 → 拒并丢弃该 server；解析后的 stdio `env` 值同样校验）；im-mcp.json 不再接受字面值凭据（stdio `env` 须 `$VAR` 引用、HTTP header 一律走 `secrets`），且该文件读也拒；IM 压缩模板对不可信内容里的伪造 `⟦…⟧` 发送者标记与闭合标签做中性化（真实标记变为 `[im:…]` 纯文本——发送者 id 仍以文本保留，但标记不再携带可伪造的权威）；Bash 访问 im-mcp.json / 凭证 vault / IM 密钥与任务数据文件（preferences.json、scheduled-task*.json）增加路径感知检查——把每个命令 token 与受护 basename 做真实 glob 匹配，覆盖扩展名通配（`*.key`、`*.j??n`）、方括号（`[m]aster.key`）、前导通配（`*mcp*`、`*.json`）、引号拼接、`$var`/链式 `$var` 间接、`--include=<glob>` 标志值与 `find -name`，而无法匹配的宽 glob（`im-mcp-backup*`、`*.md`、`ls *`）保持放行；经 symlink 父目录或 dangling symlink（单跳、含相对目标）写入 denied 目录时按最深存在祖先解析并拒绝（多跳 dangling 链仍 fail-open——见下「已知取舍」）。worker env（A）：`buildChildEnv` 改白名单——不再继承 provider key（`ANTHROPIC_*`/`OPENAI_*` 等）、`PI_*`、代理变量与内部 `CCV_*`，仅保留 OS 基础/locale 并回填 `CCV_LOG_DIR`/`CLAUDE_CONFIG_DIR`（真实鉴权本就走 vault→回环代理→占位 models.json）。Pi 流式文本（B）：纯工具调用的 assistant 消息不再留空行（`\n\n` 分隔改为在下一条消息首个 text_delta 时懒加）。Coverage: `im-deny.test.js`, `pi-guard.test.js`, `pi-mcp.test.js`, `pi-compact.test.js`, `im-process-manager.test.js`, `pi-harness.test.js`。

- **已知取舍（Phase 3，行为变化需在发版说明披露）**:
  - F5 严格化后，stdio MCP server 无法再用字面值 env 注入凭据（`$VAR` 引用的变量在 worker 白名单 env 里也不存在），stdio 凭据实际不可用——HTTP server 请改用 `secrets`（vault 引用）；stdio 凭据支持待后续（vault 注入 stdio env）。所有 server 被 drop 时 MCP 静默不加载（worker 仍正常启动，仅 MCP 缺失）。
  - F5 拒所有字面 HTTP header（含 benign 如 `X-Tenant-Id`/`Cookie`)；暂只支持 authorization 类经 `secrets`。如需非 auth header，后续在 `SECRET_HEADER_RE` 外提供受控通道。
  - A 剥 `HTTP(S)_PROXY`/`ALL_PROXY`/`NO_PROXY`/`NODE_EXTRA_CA_CERTS` 等：强制走企业代理或 TLS 审查的网络下，worker 直连会失败/绕开受审代理（主进程不受影响）。如需，后续把代理配置经 profile/带外传给 worker，而非继承 env。
  - F6：压缩摘要里真实发送者标记被中性化为 `[im:…]` 文本（无法与伪造区分，宁失权威形式）。
  - B：重试去重为已知限制——Pi 的失败/溢出重试信号没有可靠的事件点来截回失败片段（失败时 handleRunFailure 会多发一个空 assistant message_start、溢出重走 compaction_end），故重试不再截回；失败尝试的部分文本可能短暂出现在流式卡里，权威最终文本（getLastAssistantText）不受影响。
  - F7/Bash 与 F8/symlink 为「减速带」非硬边界：反斜杠转义、`$()`、base64/python 编码、多级 dangling 链等更复杂形态仍 fail-open（见 im-deny.js 的 F7 段注释）。

## 1.9.41

- feat(web): **新增 Agent-Loop 分析时间轴** — 左侧栏新增入口，点击弹出全屏分析窗：主 Agent 在上分「思考」与「工具调用」两条泳道，子 Agent/Teammate 各占一行标出进场/退场；顶部缩略图可拖动/缩放主时间轴，点击分段在右侧查看工具入参/结果详情；轮次面包屑点击缩放至该轮，双击分段放大；「压缩空闲」默认开启把空闲间隔折叠为固定宽条带；「跟随最新」实时会话固定到最新。打开弹窗自动加载全部历史（limit=0），关闭重连回窗口化。时长由请求边界估算。Coverage: `agent-loop-model.test.js`, `agent-loop-i18n.test.js`。

- feat(web+server): **下调上下文压缩水位** — 内置默认压缩规则的提醒水位从 75% 提前到 70%（按 `executionTiming` 弹气泡提醒）；流式强制压缩水位从 960K 提前到 900K tokens（硬编码、不可配置），达到即打断当前会话并注入默认压缩脚本。Coverage: `context-compaction.test.js`, `context-compaction-wiring.test.js`, `compact-inject-wiring.test.js`。

## 1.9.40

- feat(web): **活跃 SubAgent/Teammate 面板行首状态点改为角色头像** — 每行用 getTeammateAvatar（hash 取色 + 角色 SVG）。卡片仅 `--sdk` 挂载，subAgent/teammate 行统一走该管线；非 SDK 的 glyph 兜底为防御性保留（当前不可达）。列表头像不闪烁（活跃感由标题栏 liveDot 承担），pending 变暗。hash 输入为 teammate 名或稳定 task key（非可变 title），避免 join 前跳色。Coverage: `active-agents-bar.test.js`, `chat-active-agents-wiring.test.js`。

- fix(web): **网络报文详情非 mainAgent 选中时隐藏「上下文用量」「MCP 状态」tab** — 这两个 tab 是会话级（整个 SDK 会话）内容，与单个报文无关；门控从 `sdkMode` 收紧为 `sdkMode && isMainAgent(request)`，SubAgent/Teammate 选中不再显示不属于它们的 tab，mainAgent 选中不变。tab 条 active-key 兜底在活跃 tab 被隐藏时回落到「Context」。Coverage: `detail-panel-sdk-tab-gate.test.js`。

- feat(web+server): **通讯软件集成支持按平台选择大模型** — 各 IM 平台（钉钉/飞书/企业微信/Discord）「高级设置」新增「选择大模型」下拉：可把该平台独立接到某个代理 profile 对应的大模型（上游地址/模型/密钥），留空跟随全局默认，选项复用 `/api/proxy-profiles` 列表。选择存于该平台 `preferences.json.<platform>.proxyProfileId`，worker 启动时（导入 proxy/interceptor 之前）写入 `IM_<id>/active-profile.json` 生效，SDK 与 legacy PTY worker 均接入。运行中切换弹「重启生效」提示；pinned profile 被删时运行期回退 Default、UI 标「已删除」。升级安全：config 为空且 workspace 已有 pin 时首次启动会把该 pin 采纳进 config（不丢用户既有选择），之后才以 config 为权威；旧客户端/旧 tab 的全量保存缺该字段时服务端回填保留 pin。worker 顶部 `process.chdir(IM_<id>)` 兼容手动启动。Coverage: `im-proxy-profile.test.js`, `{dingtalk,feishu,wecom,discord}-config.test.js`, `im-routes-gap.test.js`, `im-proxy-profile-select.test.js`, `new-ui-i18n.test.js`。

- feat(web): **SDK subAgent 聊天气泡头像用 teammate 肖像与悬浮卡片严格一致，并改用任务描述作标签** — 聊天气泡 subagent 走 getTeammateAvatar（角色 SVG + hash 取色），与活跃卡片 hash 同一身份 `sa:<toolUseId>`（spawn 块的不可变 tool_use id，纯转录派生、不依赖 task store）。身份按与卡片一致的鲁棒 join 解析（行内 conv 通道 `sub-<suffix>`，与 spawn 块 id 字节一致；否则用行自身 prompt 前缀），覆盖全部轮次/并行兄弟/后台 spawn，任务完成/批重置后头像仍保留。subagent 气泡标签从 `SubAgent:<subtype>` 改为 `SubAgent: <description>`（全模式），与卡片标题一致，无 description 时回退 subtype；glyph 由 spawn 的 `subagent_type` 显式传入（不再从描述文本反推，Search/Plan 主题 glyph 保留），角色筛选 chip 按 subtype 聚合。sdk subagent 行纳入头像动画 post-pass（仅最新一条播入场）；merged tool-run 不再跨 subagent 任务合并。spawn tool_use 映射按 requests 引用记忆化。teammate 不变；非 sdk 行保留 glyph 兜底。Coverage: `activeAgents.test.js`, `chat-subagent-avatar.test.js`, `avatar-animation-post-pass.test.js`, `chat-active-agents-wiring.test.js`, `tool-run-merge.test.js`。

- fix(web): **压缩水位线改为窗口最后 10% 才显示** — 虚线原以固定 ≤100K token 判定「接近阈值」，在 1M 窗口（Opus 4.5）上 22% 用量就出现；改为窗口上限的 10%：任意窗口大小下，75% 阈值都只在用量进入最后 10%（≥65%）后才显示。窗口上限不可用时以阈值自身作近邻基准。Coverage: `context-compaction.test.js`。

## 1.9.39

- feat(web+server): **压缩设置入口图标改为压缩包 + 压缩规则支持项目独立配置** — 「上下文压缩设置」菜单行图标从「向内收缩」箭头改为「压缩包（归档盒）」图形，让用户直看出「打包压缩上下文」的含义。压缩规则从机器全局改为普通用户偏好（与 `themeColor` 一致），可随项目独立配置（fork）覆盖；无该配置的旧偏好仍归一化出内置默认规则，向前/向后兼容。Coverage: `api-preferences.test.js`, `project-prefs.test.js`, `context-compaction-wiring.test.js`。

## 1.9.38

- feat(web): **上下文压缩改为首次超阈值即弹出** — 去掉「连续两个超阈值读数」去抖：轮次结束时出现第一个新鲜的超阈值读数，立即按执行时机弹出确认气泡（或倒计时/自动注入）；新鲜度指纹、滞回、冷却、延后与失败熔断不变，960K 强制压缩不变。设置弹窗说明文案（18 语言）与 README 同步更新。Coverage: `context-compaction.test.js`, `context-compaction-i18n.test.js`, `context-compaction-wiring.test.js`。

- feat(web+server): **上下文压缩设置** — 快捷设置菜单新增「上下文压缩设置」入口，沿用「快捷指令」的列表管理（新增/编辑/删除/拖拽/启停），每条可配标题、自定义压缩脚本、触发阈值（按百分比或 K Token）与「执行时机」（用户选择 / 30 秒 / 3 分钟倒计时 / 自动执行）；配置存 `preferences.json` 全局 `contextCompaction` 键。轮次结束且空闲时读取用量（SDK 快照 / PTY context_window），超阈值读数即触发：倒计时模式弹出浮于输入框上方、左对齐四芒星的气泡并倒计时，到点自动执行（不可见时暂停）；自动模式直接注入；手动模式等用户点按。「(x)」为拒绝本次并延后提醒（下一轮结束或上下文 +50K/+5% 先到再提醒）。注入经服务端空闲守卫（SDK sendUserMessage 轮闸门 / PTY chatQueue.injectCommand 严格锚定）；含滞回、冷却、失败熔断与多标签页去重。Coverage: `context-compaction.test.js`, `context-compaction-wiring.test.js`, `context-compaction-i18n.test.js`, `chat-queue-inject-command.test.js`, `compact-inject-guard.test.js`, `compact-inject-wiring.test.js`, `sdk-session-state.test.js`, `api-preferences.test.js`。

- fix(web+server): **任务面板退化 `#id` 行** — SDK 模式下任务面板部分任务只显示 `#taskId`。`getSdkTaskSnapshot` 与客户端 `applySnapshot`/`restoreFromStorage` 用共享 predicate（`@ccv/core/sdk-task-label`）过滤"无 label"（`description`/`summary` 均为空）的 terminal 残留；`TaskProgressHud` label fallback 扩为 `subject || description || #id`；同时修复服务端 sdk-task 表 fold 时 prev 总为 undefined 导致 merge 失效、以及 task_started re-fire 继承旧 terminal status 的两个 bug。PTY stub 占位仍按设计保留。Coverage: `sdk-task-table.test.js`, `sdkTaskTracker.test.js`, `sdkTaskTracker-persist.test.js`, `task-progress-hud.test.js`, `sdk-task-label.test.js`。

## 1.9.37

- feat(web): **移动端「新建工作区」升级为「工作区管理」** — 汉堡菜单原「新建工作区」入口改为「工作区管理」二级弹窗：上半列出活动中的工作区（轮询 `/api/live-processes`）可直接切换视图，绑定项目永远置顶、无 live 进程时合成兜底行保证随时可切回；下半「新建工作区」复用原选择器。切换后移动端 header 项目名跟随当前查看的工作区，血条在切换瞬间清零、不再回填上一个项目的残留百分比。Coverage: `workspace-manager-modal.test.js`, `resume-sessions-map.test.js`, `new-ui-i18n.test.js`。

- fix(server): **模型 system prompt 匹配改为分层段匹配** — 按「家族锁定 + 版本消歧」：ident 链锁定家族（忽略大小写与厂商前缀，必须命中），版本号只在同族条目中排序、不否决——版本对不上时落最接近的同族条目而非兜底（`vendor/DeepSeek-V4.1-Flash-1017` → `deepseek-v4-flash`、`GLM-5.4`/`GLM-6` → `GLM-5.3`）。用户层与内置层均保留旧子串作兜底。Coverage: `model-system-prompts.test.js`, `builtin-model-prompts.test.js`。

- fix(server): **工作区 active/角色变更实时对齐已 seed 的会话代理绑定** — 绑定新增 `origin`（seed/用户）与所属 workspace 标记，`_loadProxyProfile` 成功后只把当前 workspace 的 seed 来源绑定重算为最新 active/角色；用户显式 session 选择永不被覆盖，`'max'` 不回落语义不变。Coverage: `proxy-session-registry.test.js`, `proxy-session-seed-reseed.test.js`, `sdk-session-proxy-binding.test.js`, `api-proxy-profiles-scope.test.js`。

- fix(web): **「上下文已压缩」提示条可关闭并自动消失** — 新增右侧 × 关闭按钮，并在新一轮对话（turn）开始时自动隐藏（本次压缩若发生在进行中 turn 内则保留显示）；宽度从全宽改为与任务列表一致的 800px 居中对齐。Coverage: `sdk-error-dialogue.test.js`, `new-ui-i18n.test.js`。

- feat(web): **折叠工具胶囊内联展示调用摘要** — pill 模式下工具胶囊从「调用工具: Bash」变为「Bash: Run sudo true to refresh sudo credentials」，摘要由新增的按工具注册表 `apps/web/src/utils/toolSummary.js` 从 input 提取（Bash 取 description/命令首行、Read 取路径末 3 段、TaskUpdate 取 subject 等，新工具只需加一条注册项）；摘要文本比工具名再浅一档（新变量 `--text-summary-faint`），「调用工具:」前缀及 `ui.toolsUsed` 键删除；胶囊改为每行一个纵向排列，420px 省略号截断。Coverage: `tool-summary.test.js`, `minimal-chat-wiring.test.js`。

- feat(web): **合并连续输出的「思考过程」标注各 turn 时间** — minimal chat 合并气泡里每个 turn 的思考折叠条标题后追加该 turn 的调用时刻（复用 formatTime，与工具胶囊 Popover 的调用时刻同源），便于区分连续执行的不同 turn；非合并气泡不显示。Coverage: `minimal-chat-wiring.test.js`。

## 1.9.36

- fix(server+web): **检测到其它 cc-viewer 实例时更新流程不再卡死** — 「版本信息」弹窗的 `another_instance` 错误改为警告提示，新增「仍要继续更新」按钮（danger + 二次确认），确认后经 `POST /api/update/start { force: true }` 绕过多实例端口扫描继续下载/重启；文案明确说明服务重启将中断当前会话与其它实例的连接。Coverage: `update-job.test.js`, `update-routes.test.js`, `update-modal.test.js`。

- feat(server+web): **代理热切换改为按会话隔离** — 此前改代理是进程级全局：所有会话与所有 tab 的下一次请求都会跟随，因为上游选路与出站改写都读同一个全局 `_activeProfile`，且 `proxy_profile` 广播不按视图过滤。现在每个 SDK 会话持有自己的绑定（进程内 `instanceKey → { main, roles }` 映射，激活时以当时 workspace 生效值 + 既有角色分配 seed、不落盘），proxy 与 fetch hook 按请求自带的 `x-ccv-instance` 头逐请求解析生效 profile；改代理默认 `scope:'session'` 只影响当前会话。绑定视图经服务端 `currentInstanceKey` 无条件解析到当前实例（无 key 时服务端再按绑定 cwd 兜底），不会静默降级为全局。仍保留「设为全局默认」入口（仅影响之后新建的会话）；PTY 与旧版（无 scope）客户端维持原 workspace/全局行为。Coverage: `proxy-session-registry.test.js`, `proxy-session-override.test.js`, `sdk-session-proxy-binding.test.js`, `api-proxy-profiles-scope.test.js`, `proxy-session-scope.test.js`, `api-preferences-gap.test.js`, `new-ui-i18n.test.js`。

- fix(server): **修复 SDK/CLI worker「Not logged in · Please run /login」** — cc-viewer 场景真实鉴权由 proxy 层注入（激活 profile 的 apiKey 从 credential vault 解密后写入出站头），spawn 出的 claude 子进程本身无凭据，其启动「未认证连通检查」会报未登录。新增 `server/lib/anthropic-auth-placeholder.js`：无 `ANTHROPIC_AUTH_TOKEN`/`ANTHROPIC_API_KEY` 时注入占位 ANTHROPIC_API_KEY 让 claude 跳过该检查（不覆盖用户凭据、避免双源告警），并把生效 key 的 tail 写进 `.claude.json` 的 `customApiKeyResponses.approved` 使交互 TUI 静默采纳。已接入 SDK IM worker 的 childEnv。Coverage: `anthropic-auth-placeholder.test.js`。

- feat(server): **IM worker（钉钉/飞书/企微/Discord）改用 Claude Agent SDK 启动（去 PTY）** — worker 入口改为 `ccv --im-sdk <id>`（裸 `--im` 为别名，`--im-pty` 保留为隐藏排障口），以 SDK query 替代 node-pty 拉起的 claude CLI，规避无人值守时卡在首次运行信任/旁路确认框。锁、`IM_<id>/` 工作目录、CC_APPEND_SYSTEM.md 人格、内置技能、7050-7099 端口段与 `CCV_IM_DENY=1` 全部保留；桥接新增 headless deps（sendPrompt/interrupt/isSessionAvailable/getReplyText），出站文本优先取 interceptor 实时文本、回退 SDK result。权限安全：bypass 下 CLI 不调 canUseTool（CLAUDE_SDK_CAN_USE_TOOL_SHADOWED），IM worker 的权威拦截层改为 sdk-manager 挂载的 in-process PreToolUse hook——硬拦 IM 规则（含 Grep/Glob/NotebookRead 凭证读取、外泄/提权 Bash），无人值守时再拦交互工具（AskUserQuestion/ExitPlanMode）与 publish，不挂起等人工。Coverage: `im-sdk-bridge.test.js`, `sdk-unattended.test.js`, `server-im-worker-sdk.test.js`, `im-permissions.test.js`, `im-deny.test.js`, `im-process-manager.test.js`, `im-spawn-test-guard.test.js`, `cli-extra.test.js`, `cli-modes.test.js`, `cli-deep.test.js`, `cli.test.js`, `branch-cli.test.js`。

- feat(web): **重启更新期间提供全屏等待感知** — 点击「立即重启并更新」后服务需经历旧进程退出、helper 安装新版本、重新监听的不可达窗口，此前页面看似正常却会整体挂起。新增固定全屏遮罩：先告知「重启约需 2 分钟、完成后页面自动刷新」，超过该窗口仍未就绪则切换为「仍在等待服务恢复（最长约 15 分钟）」；重启期间「版本信息」弹窗不可再被关闭（遮罩点击、Esc、关闭按钮均已禁用）。就绪检测沿用现有 `/api/version-info` 的 processId 轮询，无需新增服务端端点。Coverage: `restart-overlay.test.js`, `update-modal.test.js`。

## 1.9.35

- feat(web): **右键菜单移除「复制相对路径」,「复制路径」按类型区分文案** — 文件浏览器与 GIT 变更面板的右键菜单去掉「复制相对路径」项；原「复制路径」在文件上显示为「复制文件路径」、文件夹与项目根（空白区）上显示为「复制文件夹路径」。Coverage: `file-context-menu.test.js`, `new-ui-i18n.test.js`。

- feat(web): **文件浏览器右键菜单新增「新建工作区(会话)」** — 文件夹节点与空白区（项目根）右键菜单新增该项，直接以该文件夹为根启动工作区，无需再经目录选择器；行为与工作区选择器一致（已有历史日志的文件夹自动带 `-c` 续接；Electron 多标签页经 IPC 新开标签页，当前标签页不被改绑）。Coverage: `file-context-menu.test.js`, `file-context-menu-actions.test.js`, `workspace-launch.test.js`。

- fix(server+web): **forceNew「新建工作区(会话)」对话区切到新实例的空会话(PTY + SDK)** — 文件浏览器对当前项目根 forceNew 启动新实例后，聊天视图立即切到该实例的空白会话，不再停留在旧对话。PTY 与 SDK 均支持；普通启动/重启重建实例的行为不变。Coverage: `v2-session-select.test.js`, `events-instance-live-empty.test.js`, `pty-manager-instance.test.js`, `sdk-force-new.test.js`, `v2-retire-instance.test.js`, `force-new-view-blank.test.js`, `view-cache-restore.test.js`。

- feat(web): **弹窗文件浏览器（FileBrowserModal）同步支持「新建工作区(会话)」** — 目录树行、网格/列表单元格与空白区（当前目录）的右键菜单均新增该项，行为与侧栏文件浏览器一致；启动成功后弹窗自动关闭（Electron 多标签页新开标签页时弹窗保留在当前标签页）。Coverage: `file-browser-modal.test.js`。

- feat(web): **右键当前项目根「新建工作区(会话)」改为新开全新会话实例** — 右键文件夹等于当前项目根时，启动一个不带 `-c` 的全新 claude 实例（同目录双进程，互不共享对话），视图自动锚定到新实例（header 出现同项目第二个 tab）；右键其他目录保持原语义（有历史日志带 `-c` 续接）。Electron 多标签页下同目录新开标签页；SDK 模式降级为普通启动。Coverage: `pty-manager-instance.test.js`, `branch-routes-workspaces.test.js`, `api-workspaces.test.js`, `workspace-launch.test.js`, `file-context-menu-actions.test.js`。

- fix(server): **同 cwd 双实例写入侧隔离** — 文件浏览器对当前项目根「新建工作区(会话)」forceNew 起的第二个 claude 实例，在共享单 server 下不再与旧实例串日志：终端 `/resume` 切换按实例独立 arm/消费（SessionStart hook 经 env 携带发起 PTY 的 instanceKey）；无 metadata 请求（heartbeat/countTokens）按实例路由，不再落到进程级"最后发言"会话；同项目 forceNew 重绑保留存活实例的会话绑定与 owner.lock；resume 一个正被另一存活同 cwd 实例写入的会话返回 409 并提示，避免两个 claude 进程共写同一 journal。Coverage: `v2-core.test.js`, `v2-resume-switch.test.js`, `resume-route.test.js`, `session-start-bridge.test.js`, `resume-history-i18n.test.js`。

- feat(server): **SDK 模式同 cwd「新建工作区(会话)」改为并列 +1,不再替换旧会话** — 同一目录可并存多个 SDK 会话,header 出现两个可切换 tab(项目 [1] [2]),各自收发互不串;普通启动仍复用该目录的稳定会话。配套隔离:resume 属主守卫纳入 SDK 存活性并按当前持有者判定、并发 resume 去重、关闭会话不误伤存活兄弟。Coverage: `sdk-multi-session-route.test.js`, `sdk-force-new.test.js`, `v2-retire-instance.test.js`, `resume-route.test.js`, `live-processes-close.test.js`, `sdk-session-registry.test.js`。

- fix(server): **同 cwd SDK 兄弟会话 [对话] 面板冷挂载窗口不再串话** — bound 视图连接在 header 首轮轮询解析出 `boundInstance` 之前，服务端在 attach/connect 时直接把该客户端的视图实例戳补齐为 bound cwd 的主实例，不再等客户端水合，两个同 cwd 会话的 frame(modal/queue/spinner/系统行)不再互相送达。Coverage: `ws-instance-isolation.test.js`。

## 1.9.34

- feat(web): **SDK 活跃代理面板支持浏览器刷新恢复** — SDK 模式的活跃代理（subAgent/teammate）面板状态经 localStorage 按 sessionId 持久化（LRU 上限 10、TTL 24h），浏览器刷新后从检查点恢复显示；种子恢复为 seed-only，服务器权威快照到达后再 reconcile，空快照保留旧面板不再误清。同时修复 boot 首次激活把 WS replay 刚恢复的面板重置掉的问题（boot 不再当视图切换处理），并覆盖 `sdkMode` 水合窗口：以 tracker 实际状态（`hasSdkState()`）为门禁防止 boot 期 hook 路径误清已恢复的面板，sdkMode 翻 true 后 `restoreFromStorage` 在持有未验证种子时重新发布以恢复显示。Coverage: `sdkTaskTracker-persist.test.js`, `chat-active-agents-wiring.test.js`。

- feat(web): **GIT 变更面板显示当前分支** — 单仓库项目在面板顶部新增「当前分支: xxx」行（服务端明确 detached 时显示回退文案，旧服务器/请求失败等未知状态不显示 chip）；多仓库项目在每个仓库标题行内显示对应分支名。Coverage: `git-changes-branch.test.js`。

## 1.9.33

- fix(server): **自更新重启保留 ACCESS_TOKEN，已打开页面平滑恢复** — 自更新重启时把当前 token 经 `restart-config.json`（0600，helper 读入内存即删）交接给新进程（env `CCV_ACCESS_TOKEN`），新进程仅在严格 32 位小写 hex 校验通过时采用、模块加载即读即删 env、缺失/非法回退随机；不写 `preferences.json`，手动重启仍轮换。仅自更新重启生效（首次由旧版本发起的更新除外）。Coverage: `access-token.test.js`, `server-access-token-env.test.js`, `restart-helper.test.js`。

## 1.9.32

- feat(web+server): **文件浏览器导航与视图增强** — 弹窗文件浏览器（FileBrowserModal）新增前进/后退历史（Alt+←/→、Cmd/Ctrl+[/]）、地址栏（双击面包屑空白 / Ctrl/Cmd+L 编辑，支持相对与绝对路径、文件路径定位并预览）、列表/网格视图切换（每目录记忆）、按名称/大小/修改时间排序（列表列头可点击，目录始终置顶）、当前目录文件名过滤（输入即时过滤并高亮命中）。`/api/files` 与 `/api/target-files` 新增 `size`/`mtimeMs` 字段和 `?sort=&order=` 参数（不传保持现有行为）；`/api/resolve-path` 与 `/api/target-resolve-path` 新增 `absolutePath` 分支（admin + same-origin 门禁，realpath + containment 校验）。Coverage: `fileBrowserHistory.test.js`, `fileBrowserPrefs.test.js`, `fileBrowserFilter.test.js`, `formatters-gap.test.js`, `file-sort-lib.test.js`, `api-files-fs.test.js`, `api-target-files.test.js`, `api-target-files-fs.test.js`, `file-browser-modal.test.js`。

## 1.9.31

- feat(web): **定时任务侧边栏快捷列表** — 左侧导航栏新增时钟图标，hover/click 弹出等待执行的任务列表（内容预览 + 实时倒计时），点击某行打开定时任务弹层并自动定位（选中 + 滚动）到该任务。数据经 SSE 自动刷新。Coverage: `schedule-nav-button.test.js`。

- feat(web): **审批默认值与选项调整** — 权限自动审批默认改为免审批（-1），Plan 自动审批默认改为 60 秒倒计时，问答题托管默认改为 5 分钟；问答题托管选项新增 1/5 分钟、删除 20/30 分钟。Coverage: `auto-approve-options.test.js`, `ask-auto-answer-menu.test.js`。

- fix(web): **UI 细节修复** — 定时任务弹层 prompt 输入框去除左右多余出血；快捷指令图标从 AgentTeam 双人形改为闪电；问答题托管"0 分钟"改为"模型自主决策"；代理热切换 chip 默认透明、hover 才显示背景；移动端自定义专家编辑弹窗隐藏左侧文档面板。

## 1.9.21 ~ 1.9.30 版本汇总

- feat(web+server): **持久记忆文件夹改为应用内文件浏览器打开** — 缓存面板「持久记忆」区的文件夹图标改为在内置 FileBrowserModal 中打开项目 memory 目录（根目录即 memory 目录），不再调起 OS 资源管理器；远程/无 GUI 服务器也可用。目录不存在时自动创建（与原 OS-open 行为一致）。Coverage: `api-target-files.test.js`, `external-folder-targets.test.js`。

- feat(web): **概念文档弹窗标题新增「复制 Markdown」按钮** — UltraPlan、Tools、CustomUltraplanExpert 等 ConceptHelp 弹窗与系统提示词「参数文档」弹窗的标题旁出现小复制图标，点击把该文档的 markdown 原文写入剪贴板。LAN HTTP 场景经 `copyTextToClipboard` 兜底。Coverage: `copy-markdown-button.test.js`。

- fix(server): **应用内自更新在会 302 的 npm 镜像上不再失败** — 下载改为 `redirect: 'follow'`,安装包完整性校验不变。Coverage: `update-job.test.js`。

- fix(web): **活跃代理卡片显示错位/多计修复** — (1) `deriveActiveAgents` 不再统计无 `promptSnippet` 的 agent task（防御性过滤：SDK schema 中 prompt 为可选字段，缺失时视为非真实 Agent 派生）；(2) `buildAgentToolUseMap` 扩展为索引整个 transcript 中的 Agent/Task tool_use（而非仅 mainAgent 行），teammate 派生的嵌套 subagent 现在能 join 到真实名字而非回落到短 description（之前形如 "Read X" 的无名行）。Coverage: `activeAgents.test.js`。

- feat(web): **`--sdk` 模式输入框布局调整：导航入口内移、语音输入右移** — `--sdk` 布局下，左侧栏的「用户 Prompt 导航」头像入口移除，改为对话输入框底部左侧的圆形头像按钮（点击弹 Popover，样式与侧栏一致）；「语音输入」麦克风按钮从输入框左侧移到右侧（模型 chip 右边、发送按钮左边）。`--terminal` 模式下终端面板隐藏时行为对齐 `--sdk`；终端显示时与移动端布局保持原状。

- feat(web): **框选 assistant 消息复制自动转回 markdown** — 在 assistant 消息正文选中片段复制时,自动把渲染后 HTML 转回 markdown 写入 `text/plain`(并保留渲染后 HTML 到 `text/html` 供富文本目标);支持 GFM 表格、删除线、代码块(带语言)、有序/无序列表;`data-md-file` 本地文件链接还原为角括号包裹的 `[text](<path> "title")`,消毒控制字符防止 markdown 注入。用户气泡/跨气泡/工具卡选区仍走原生复制。Coverage: `markdown-copy.test.js`.

- feat(web): **「添加到对话」覆盖 diff、工具参数区与 AskUserQuestion 卡片** — 除 markdown 正文外，Edit/Write 工具卡片的代码 diff、工具卡片参数区（Agent 等的 prompt/description 等 KV 文本）、以及交互中的 AskUserQuestion 卡片（问题 + 选项文本）都可选中后点「添加到对话」引用；diff 按选中可见纯代码文本（不含行号、+/- 前缀与文件路径）。diff header 与行号 gutter、选项的 ◉/☑ 字形不作为选区内容；选项行拖选文本时不会误触切换选项；跨区域（markdown↔diff↔KV↔ask）选中不触发；portaled 的简化 pill / 审批弹层不受影响。Coverage: `chat-quote-i18n.test.js`.

- feat(web): **选中助手回复文字 →「添加到对话」引用 chip** — 在助手回复气泡内选中一段文字（正文/表格/代码均可）会浮出「添加到对话」按钮，点击后把选中文本作为引用 chip 插入输入框上方（可删除、点击预览全文）；发送时该引用以 `> ` 引用块拼在用户消息前一并发给 agent。slash 命令（如 `/clear`）时不拼接引用以免破坏命令识别；多行引用经 bracketed-paste 发送避免 PTY 把换行当提交。Coverage: `chat-quote-i18n.test.js`.

- feat(web): **`--sdk` 活跃 SubAgent/Teammate 浮条改为可折叠卡片列表** — 对话面板右上角浮层由头像条改为标题 + 数量 + 行列表（状态点 / 名称 / 当前工具 / 耗时）；移除 (ALL) 与点击头像过滤对话；有活跃代理即显示、结束自动消失，与角色筛选互斥；WS 重连后保留当前工具标签且不重置已运行耗时。Coverage: `active-agents-bar.test.js`, `chat-active-agents-wiring.test.js`, `activeAgents.test.js`, `sdkTaskTracker.test.js`, `new-ui-i18n.test.js`.

- fix(web): **SDK 模式代理热切换隐藏 Teammate 角色** — `ccv --sdk` 无 PTY、无法唤起 Teammate，角色分工区与其徽章在该模式下不再渲染 Teammate 行，仅保留主 Agent / 子 Agent；PTY 模式行为不变。

- fix(server): **WS-mux 冷加载背压卡死修复（会话区空白）** — 冷加载历史经 WS-mux 推送时触发队列上限，连接以 1011 关闭、页面收不到 load_end、刷新后仍空白。重构背压泵与生产者为信用式逐帧背压，修复大会话/慢链路下刷新后聊天区不显示；压缩 SSE 路径冷加载不再因 drain 等待卡满超时。Coverage: `ws-mux-backpressure.test.js`, `events-v3-cold-backpressure.test.js`, `sse-attach-buffer.test.js`, `events-attach-buffer.test.js`, `wire-compress.test.js`.

- style(web): **统一 Git 变更 / 文件浏览器刷新按钮样式** — 两处头部刷新按钮从自绘 SVG 换成与「上下文消耗」同款的 antd text 小按钮 + ReloadOutlined，压缩至 16×16 贴合 11px 标题栏；点击后无限旋转 loading 直到刷新完成（仅手动点击触发）。Coverage: `icon-svg.test.js`。

- feat(web): **GIT 变更面板文件与文件夹支持拖拽到终端或对话** — GIT 变更面板（工作树变更与本地未推送 commit）中的文件/文件夹可拖入终端追加转义路径（不发送回车），或拖入对话输入框作为附件，行为与文件浏览器一致；拖拽未推送 commit 行本身则传入该 commit id；重命名/复制条目因无有效路径不可拖。文件行右键菜单补齐「添加到对话 / 插入路径到对话」，提供键盘可达的等价能力。Coverage: `file-drag-drop.test.js`.

- fix(web+server): **自动审批/自动托管推进后弹窗不关闭修复** — 服务端实质推进后，客户端待审批/待回答弹窗与状态可靠推进为已完成；修复 instant 档下 pending 与 resolved 帧同 tick 连发时因 React 批处理读到未提交状态而漏清，并让带 id 的审批终态帧绕过视图收窄全量广播。Coverage: `plan-auto-approve-runtime.test.js`, `ask-flow-controller.test.js`, `ws-instance-isolation.test.js`, `sdk-plan-approval-guard.test.js`.

- feat(web+server): **新增「完全免审批」权限自动审批档位（-2）** — 到达即放行且解除 `npm publish` 硬闸（含 bypassPermissions 模式），仅建议隔离容器使用；任意入口选择该档统一弹 danger 确认（默认聚焦取消），快捷菜单权限行补 (?) 帮助说明两档差异并红色标注；Plan 自动审批不提供该档。Coverage: `auto-approve.test.js`, `sdk-manager-auto-approve.test.js`, `sdk-manager-query.test.js`, `api-ask-perm-extra.test.js`, `branch-routes-ask-perm.test.js`, `auto-approve-options.test.js`, `plan-auto-approve-runtime.test.js`, `ask-auto-answer-menu.test.js`, `quick-settings-i18n.test.js`, `full-auto-approve-wiring.test.js`.

- fix(web): **完全免审批帮助与确认文案改用 `rm -rf`（删除文件）作示例** — 相比 `npm publish` 更直观传达高危命令放行的含义（18 语言同步）。

- fix(sdk+web): **血条（上下文消耗）停滞修复** — SDK 模式下 /ws/terminal 增加应用层 ping（建连即发 + 周期保活）与客户端空闲看门狗（含握手超时），半开断连自动重连；上下文拉取增加 15s 超时；异常未来时间戳可自愈；断连期间已输入的队列在重连后恢复。Coverage: `server-terminal-ws-ping.test.js`, `terminal-ws-watchdog.test.js`, `sdk-context-provider.test.js`, `context-usage-view.test.js`.

- feat(web): **字幕文件支持在线预览** — SRT/VTT/ASS/SSA 解析时间区间，提供列表/原文双视图，超 1MiB/3000 条截断提示。Coverage: `subtitle-parser.test.js`, `subtitle-preview.test.js`, `preview-kind.test.js`, `preview-wiring.test.js`, `archive-preview.test.js`.

- feat(web+server): **图片预览扩展名补充** — APNG/JFIF 进入预览与缩略图/引用路由；TIFF/HEIC 归类为图片但保持下载回退。Coverage: `file-types.test.js`, `api-files-content.test.js`, `commandValidator.test.js`, `preview-kind.test.js`, `preview-wiring.test.js`, `file-browser-modal.test.js`.

- feat(web+server): **音频文件支持在线预览** — MP3/WAV/OGG/OGA/M4A/AAC/FLAC/Opus 经专用流式路由提供单区间 Range(206/416/304/If-Range)与正确 MIME,前端原生 `<audio>` 播放、可拖动进度,不支持编码或播放失败时提供下载回退。Coverage: `audio-stream.test.js`, `api-audio-stream.test.js`, `audio-preview.test.js`, `preview-kind.test.js`, `preview-wiring.test.js`.

- fix(sdk+web): **慢上游提示正确跟随请求生命周期** — 客户端断连和响应转发异常会按 requestId 结束提示；WS 重连或切回视图时恢复仍在等待的提示，已完成的请求不再残留。Coverage: `proxy-slow-upstream.test.js`, `slow-upstream-lifecycle.test.js`, `slow-upstream-replay.test.js`.

- feat(update): **CLI npm 一键更新与重启** — 下载显示真实字节进度并校验安装包，用户确认后安装并后台重启，恢复原工作目录与启动参数；失败时恢复原服务并显示诊断，检测到其他实例时提示先退出。Coverage: `update-job.test.js`, `update-routes.test.js`, `restart-helper.test.js`, `update-instances.test.js`, `update-modal.test.js`.

- feat(web+server): **统一文件预览分类与二进制保护** — 跨平台识别归档、图片、HTML、Markdown、音频、视频、字体、PDF、文本和二进制；不支持预览的文件提供只读说明与下载，文本读取增加二进制内容检测，UTF-16 BOM 文本支持只读预览；旧编码文本保持下载回退。Coverage: `preview-kind.test.js`, `preview-wiring.test.js`, `binary-sniff.test.js`, `api-files-content.test.js`.

- feat(web+server): **压缩包支持在线预览** — 全部文件入口支持 ZIP/TAR/GZIP/TGZ 目录树、文本与图片条目预览；7z/RAR/XZ/BZ2 提供说明与下载。Coverage: `archive-preview.test.js`, `archive-preview-wiring.test.js`, `api-files-content.test.js`.

- feat(web): **文件夹支持拖拽到终端或对话** — 终端追加目录路径；对话显示文件夹图标及省略中间层级的路径，发送时保留完整路径。Coverage: `file-drag-drop.test.js`.
- feat(web): **文件浏览器支持拖拽到终端或对话** — 侧栏文件拖入终端追加转义路径但不发送回车；拖入对话输入框显示附件，发送时拼接文件路径。Coverage: `file-drag-drop.test.js`, `drag-drop-zones.test.js`.

- feat(web): **文件搜索并入文件浏览器面板** — 左侧栏放大镜入口移除，改为文件浏览器标题栏刷新旁的放大镜开关；点击后搜索在文件树下方同面板展开（按钮变蓝），再次点击关闭；树与搜索之间的分界线可上下拖拽调整比例（35%–80%）；点击搜索结果联动展开文件树定位；浏览器刷新后保持搜索面板开启状态与已输入内容。Coverage: `search-into-file-explorer.test.js`, `git-changes-open-persist.test.js`.

- feat(header): **系统提示词生效后不再自动固定到顶部导航栏** — 移除「系统提示词修改」入口的自动露出机制（Web pins 块与 Electron 原生 tab bar 同步移除，激活态轮询一并删除），入口统一走汉堡菜单或手动钉住。

- feat(chat): **「查看用户 Prompt」入口迁到左侧头像导航气泡「more」** — 汉堡菜单中的入口移除；导航气泡标题栏右侧新增 more 按钮，打开同款用户 Prompt 汇总弹窗（导出 .txt / 原文/上下文/纯文本三种视图），Mobile 端长按入口不受影响。

- feat(ask): **新增「问答题自动托管」** — 快捷设置(权限/Plan 自动审批同级)新增 0/10/20/30 分钟或不托管(默认);服务端在到点时自动回答 AskUserQuestion,不依赖浏览器在线:优先选标签带「推荐」标记(内置 18 语言词表)的第一项,否则第一项;0 分钟到达即答(适合无人值守/定时任务)。弹窗显示倒计时,可点「取消托管」仅让本题转回手动(设置对后续题仍生效);截止前手动回答以手动为准(first-write-wins)。Coverage: `ask-auto-answer.test.js`(core + app 两份), `sdk-manager-auto-approve.test.js`, `branch-routes-ask-perm.test.js`, `server-ws-branches.test.js`, `api-ask-perm-extra.test.js`, `ask-flow-controller.test.js`, `auto-approve-options.test.js`, `deadline-countdown.test.js`, `ask-auto-answer-menu.test.js`, `quick-settings-i18n.test.js`.

- fix(kimi-k3): **Kimi K3 system prompt 新增工具错误熔断段** — 报错先诊断再行动、区分参数非法与瞬时故障、同工具同参数最多重试 1 次、连续失败 2 次立即停手向用户报告，修复 TaskUpdate 空调用死循环。

- feat(web): **定时任务支持 UltraPlan 模版与图片/附件** — 任务内容复用 UltraPlan 输入面板：默认选中「空模版」tab（原样发送），可选代码/调研/自定义专家；支持粘贴/上传附件（存持久路径，≤20 个）。任务存的仍是原始文本，模版包裹与路径前缀由执行器在触发时组装，摘要/toast 不回显模版壳、重编辑无双重包裹；自定义专家内容保存时快照。Coverage: `scheduled-task-store.test.js`, `scheduled-task-routes.test.js`, `scheduled-task-executor.test.js`, `ultraplan-templates.test.js`, `ultraplan-panel-embedded.test.js`, `schedule-modal-anchor.test.js`.

- fix(im): **修复 Linux 容器内钉钉 IM 已连接但 Claude 停在目录信任页导致回复超时** — 新增 `ensureOnboardingAndTrust`（预写 `hasCompletedOnboarding` + `trustedFolders` + `projects.hasTrustDialogAccepted` 到 `.claude.json`，仅 IM worker 场景生效）+ CodeFuse 配置目录回退（IM worker 启动时自动选择含 `.claude.json` 的 CodeFuse cc 目录，确保 hooks 与信任状态同目录）+ `getPtyBootState`（PTY 启动状态检测，ANSI 转义剥离 + 启动窗口限制 + 尾部扫描防误报，卡在信任页时 IM 立即返回明确错误而非等 120 秒超时）+ `.cjs` npm 启动器支持（`resolveExplicitClaudePath`/`resolveClaudeFromPath`/`pty-manager`/`cli.js` 均识别 `.cjs` 入口）。Coverage: `ensure-hooks.test.js`, `pty-manager-gap.test.js`, `im-bridge-core.test.js`, `findcc-gap.test.js`.

- fix(sdk+web): **F5 刷新后 `--sdk` 活跃 agent 头像条不再消失** — 根因是 `applySnapshot` 只回填任务、不种子 `_ownerKey`：刷新后快照先复活 strip，下一个 live 帧因 owner 误判为视图切换而全量清空、strip 永远空到下个 task_started。修复：`applySnapshot` 从快照 cwd/instanceKey 种子 `_ownerKey`；服务端 `/clear` 即清空任务表、空表也发权威 `tasks:[]` 快照、重放按 view 锚定、`skipTranscript` 后台任务在此快照中过滤。Coverage: `sdkTaskTracker.test.js`, `sdk-task-table.test.js`, `branch-server.test.js`.

- fix(web): **多工作区下后台 session 心跳不再清空前台头像条/focus** — `sdk-session-state` 的 sessionId 变化重置此前未做视图过滤；现经 `_sdkFrameMatchesView` 门控、视图切换时复位 `_lastSdkSessionStateSid`。Coverage: `chat-active-agents-wiring.test.js`.

- feat(web): **`--sdk` 模式 [对话] 右上角新增活跃 SubAgent/Teammate 头像条** — 由 WS `sdk-task` 帧派生活跃 `local_agent`/`in_process_teammate`（taskStore 快照），磨砂玻璃 28px 浮条、24px 圆形头像（teammate 复用 `getTeammateAvatar`、匿名 subagent 用 `getSvgAvatar` sub-* 图标，身份经 toolUseId/prompt 前缀 join 主会话 Agent tool_use 解析）；点头像仅显示该 agent 对话、再点或尾部 (ALL) 恢复全部，与角色筛选互斥，全部结束自动消失并复位筛选。Coverage: `activeAgents.test.js`, `active-agents-bar.test.js`, `chat-active-agents-wiring.test.js`, `sdkTaskTracker.test.js`.

- fix(web): **窄窗口下 [对话] 区被固定宽度终端分栏压成 0 宽消失** — `.chatSection` 由 `min-width:0` 改为 `min-width:280px`（对话区下限，永不被压没），`.splitContainer` 由 `overflow:hidden` 改为 `overflow-x:auto`（总宽超窗口时横向滚动、终端被挤到右侧可滚动查看，而非压扁对话）。Coverage: `chat-active-agents-wiring.test.js`.

- fix(web): **GIT 变更冲突状态徽标以红色显示** — `UU`/`AA`/`DD` 等未合并(冲突)porcelain 状态此前未在配色表中、落到灰色兜底难以察觉；现统一映射为与 `D` 相同的红色，冲突文件在变更树中一眼可辨。

- fix(sdk+web): **慢上游提示两处复活/失效修复 + 若干 P2** — toast 切视图/实例后经 5s tick 复活且永不消失（改在视图/实例切换与卸载统一 `_clearSlowUpstreamToast`）；markFirstByte 此前是死代码，计时实为到 headers 为止（改由 markFirstByte 发 resolved、finally 降为错误兜底，覆盖 headers-fast-body-stalled）；server resolved 在会话已关时回退用请求自报 cwd/instance 广播。sdkTaskTracker 切工作区即重置（不再残留上一项目清单）。mobile 60 列布局重试放宽到 ~2s（不再 3 次即弃）。Coverage: `proxy-slow-upstream.test.js`, `sdkTaskTracker.test.js`.

- fix(web): **`--sdk` 模式 [终端] 窗口开关状态跨刷新记住** — 构造时从 `localStorage['ccv_scratchOpen']` 恢复、toggle 走 `_setScratchOpen` 写回，全局共享一份、首次默认关。Coverage: `scratch-open-persist.test.js`.

- fix(sdk+web): **CR 后续修复（慢上游提示健壮性 + 若干 P2）** — 慢上游 toast 加 90s 兜底 + 切工作区/卸载即销毁；requestId 计数 + `waitingMs` 客户端自增；server cwd 回退仅当未上报 instance；计时改到首个 body chunk。composer pad 提到 12 行 + clamp 修正。sdkTaskTracker 工作区 owner 感知 + 终态批次重置。`Teammate.md` 18 locale ×2 树去 `TeamCreate`。mobile 触摸滚动修多指过渡跳动。Coverage: `ultraplan-teamcreate-free.test.js`, `mobile-touch-scroll.test.js`.

- fix(web): **SubAgent 空白 `chat-boxer` 气泡** — 纯空白 text block 为 truthy 但解析为零 segments，两条共享渲染路径（legacy + web-search in-order）在 `renderAssistantText` 后、创建 `chat-boxer` 前按 `segments.length === 0` 跳过，消除 SubAgent/Teammate 等未过滤入口的可见空气泡；合法空 system-tag 不误删。Coverage: `chat-blank-bubble.test.js`.

- fix(content): **UltraReview 提示词统一为无 TeamCreate 新版** — codeExpert 评审段与 customContent 预填样板对齐为「Agent 工具构建 team（teammate 有 name)→ 多角色评审 → 修 P0/P1、辩证 P2 → 逐一通知 teammate 退出」；清除内嵌提示词工具清单里残留的 `TeamCreate` 引用（该工具不存在）。覆盖 18 locale 的 UltraPlan.md / CustomUltraplanExpert.md、`code-expert.json`、`ultraplanTemplates.js` 与 i18n 骨架。Coverage: `ultraplan-templates.test.js`, `builtin-presets.test.js`.

- fix(web+sdk): **慢上游提示与 SDK 任务 HUD 审查修复** — 补 `server.js` 缺失的 `setSlowUpstreamListener` import；慢上游提示按请求自带的 `x-ccv-project-dir`/`x-ccv-instance` 精确归属工作区（多工作区不再串台）并经 `broadcastWsMessage` 路由，toast 常驻至请求完结（新增 resolved 帧），`waitingMs` 为真实时长；SDK 任务 HUD 在 sessionId 变更时立即清空旧清单、失败/被杀/停止任务渲染为失败态、SDK 模式忽略 hook 空快照防覆盖。Coverage: `proxy-slow-upstream.test.js`, `sdkTaskTracker.test.js`.

- feat(web): **SDK 模式接通任务清单 HUD** — `--sdk` 下 TaskProgressHud 不再缺席：新增 `sdkTaskTracker` 消费 server 转发的 WS `sdk-task` 帧（task_started/progress/updated/notification），客户端归并为 taskStore 兼容快照，HUD 直接复用现有渲染。含 `_sdkFrameMatchesView` 守卫、sessionId 变更自动重置、re-fire 状态复位。Coverage: `sdkTaskTracker.test.js`.

- feat(sdk): **慢上游在途提示** — LLM 请求等上游首字节超 30s 时经 proxy-stats 监听器广播 `sdk-slow-upstream`，前端 toast「模型响应缓慢，已等待 Ns，仍在等待…」，消除此前请求挂起数分钟 UI 死寂（如一次 ECONNRESET 前挂 164s 无任何反馈）的可观测缺口。utility 探针豁免，PTY/proxy-only 进程零成本。Coverage: `proxy-stats.test.js`.

- fix(web): **文件浏览器树子目录单击打开错误路径** — 树行的根路径被 `openItem` 再拼一次 `currentPath` 得到 `skills/skills/foo/...`；改为 `openItem` 接受显式根路径，树直接传入。Coverage: `file-browser-modal.test.js`.

- fix(web): **`--sdk` 模式手机端终端对齐桌面 scratch 终端** — overlay 在 sdkMode 下改挂 scratchOnly 多 tab shell（唯一宿主，含 iPad），支持 tab 切换/新增/关闭与底部虚拟键栏。Coverage: `scratch-workspace-switch.test.js`, `mobile-term-layout.test.js`.

- fix(server): **`/events` 冷加载 convSeqs 收敛并入单遍扫描** — 快照扫描已解析的行被 coverage 段再次 `JSON.parse` 且无 yield，热路径叠加 O(window 字节) 同步解析。合并进单遍并恢复事件循环 yield。Coverage: `v2-meta-rows.test.js`.

- fix(web): **工具文件变更监听的 `_toolUseMap` 不再无界增长** — LRU 砍头时同步删除 map 中被砍 id 的 `{name, input}` 条目（Write 的 input 是整个文件内容），长会话/长开 tab 内存不再无限累积。Coverage: `tool-file-change-controller.test.js`.

- fix(web): **审批 dismissal 守卫收紧** — `_setApprovalKind` 仅 `reason === 'view-switch'` 视为合成清除（未知 reason 不再静默清 pending 并抹 dismissal）；`ChatView._approvalViewSwitchClear` 改为按 ptyPlan/ask 槽位记录，修复同次 view-switch 清两槽位时后者误判真清、重开已最小化弹窗。Coverage: `approval-dismissal.test.js`.

- test(server): **补 SDK 活性两分支用例** — 审批 settle 后 watchdog 重新武装判死沉默 child；lost-result backstop 武装后有新消息到达时释放 turn-stuck 误判。Coverage: `sdk-manager-query.test.js`, `sdk-manager-lost-result.test.js`.

- perf(web): **切换/发送长上下文对话时界面长时间迟滞** — 工具文件变更监听（`ToolFileChangeController.check`）此前在每个 SSE tick 都对所有会话 + 所有请求的全部 messages 做两遍全量遍历；长会话里每个 request.body.messages 都是累积前缀，求和即 O(上下文²)，且与「当前/新会话」无关，故新开会话也同样卡。改为按「session/request 对象引用」的 WeakMap 增量游标，只扫自上次以来新增的 messages（尾部一条重扫以覆盖流式合并进已扫 message 的 content 增长），tool_use 映射跨调用持久累积防止漏判文件修改；冷加载/切会话时由 ChatView 调 resetCursors 整体重建。Coverage: `tool-file-change-controller.test.js`.

- fix(server): **打开有预载历史的项目（SDK 模式）后发新消息不刷新对话画面** — 历史会话目录被 live-feed 重连时以 `suppressExisting` 同步种子读取，把 attach 前已落盘的新消息当历史吞掉（offset 越过、永不重读），画面冻结在预载历史上、仅刷新可见。改为按 feed 上次观察到的字节水位线抑制：种子只读到水位线、其后内容按 live 广播（既不错吞新消息，也不重放历史）。Coverage: `v2-live-feed.test.js`.

- feat(server+web): **SDK 模式 Agent-Loop 感知修复与权威轮次边界** — 会话状态携带 turnId+turnStartedAt（防迟到 idle 清新回合 spinner）；SDK 消息流按 ≤1/s 合并活性帧（覆盖工具/压缩阶段）；新增 `agent_loop_start`/`agent_loop_end` SSE 帧（SDK 真 result 即时、PTY 防抖后/打断即时，两模式统一，过滤后台任务伪 result）；prompt/push 即刻点亮 spinner。配套语音播报新增 `agentLoopStart`/`agentLoopEnd` 事件（默认关闭，18 语言，防与 turnEnd 双响）；插件新增 `onAgentLoopStart`/`onAgentLoopEnd` hook 与 service 插件 `agent_loop_*` 事件。Coverage: `sdk-agent-loop.test.js`, `agent-loop-server-events.test.js`, `agent-loop-voice.test.js`, `sdk-session-state.test.js`, `voice-pack-events.test.js`, `turn-active-gating.test.js`, `stop-button-turn-active.test.js`.

- style(web): **GIT 变更 commit 行移除作者名** — 每条 commit 的展示不再渲染作者，把空间留给 commit 描述;hash / 描述 / 时间 / 增删统计保持不变。

- feat(web): **项目文件浏览器点击文件直接展示内容** — 树面板此前单击文件只选中、需到右侧网格双击才打开。现树中点击可打开的文件直接展示其内容（html/图片/文本预览，复用 openItem 的打开决策），同时保留选中高亮；点文件夹行为不变（右侧展开）。Coverage: `file-browser-modal.test.js`.

- style(web): **SDK 错误条限宽 800px** — 错误/重试进度条宽屏下原本随消息列铺到 1400px,现夹到 800px（两侧随视口留白）,800px 以下保留 20px/侧。Coverage: `sdk-error-dialogue.test.js`.

- fix(web): **SDK 错误行重试中不再与「恢复中」并行显示** — 手动重试把行标 `recovering` 后，此前只把 [重试] 按钮换成行内「恢复中」小字，错误文本仍整条渲染，与顶部恢复进度行并行出现。现 `recovering` 的行整条隐藏，只保留恢复进度行；重试失败（`recovering` 复位）才重新出现，成功则清除该行。同步移除不再引用的 `.sdkRetryRecovering` 样式。Coverage: `sdk-retry-inline.test.js`.

- fix(web): **view-switch 后已最小化的 SDK ask 弹窗不再重开** — view 切换把 `pendingAsk` 清成 null 触发 `id→null`，被 dismissal wipe 误判为真 clear 而清掉 minimize;attach 全量 replay 用同一 id 走 `null→id` 保留分支，但 dismissal 已丢失、弹窗重开。现把 view-switch 合成 clear 标记为 `reason: 'view-switch'`,wipe 判据对它放行（真 clear 仍 wipe）;ask 与 ptyPlan 共用同一判据，一并修复。Coverage: `approval-dismissal.test.js`.

- fix(server): **丢失 result 兜底不再误吞下一回合 result** — 强制结算的回合改记代际 epoch，迟到 result 只在无活回合可归属时丢弃；新回合 result 正常配对。修复 v1.9.18 兜底计数器残留吞 result、致下一回合被误判 turn-stuck 的问题。Coverage: `sdk-manager-lost-result.test.js`.

- fix(server): **首次 `ccv --sdk` 首回合对话不再卡渲染** — `/events` 冷加载窗口（冷读冻结快照→注册广播列表）内的 live 增量原本丢失无重放，首回合恰好落入。现加 attach buffer：冷加载期间挂缓冲代理入队窗口增量，load_end 后按序回放再换真实客户端，`v3_conv` 按冷包 coverage 去重。Coverage: `sse-attach-buffer.test.js`, `events-attach-buffer.test.js`.

- fix(web): **粘贴到 [对话输入框] 的图片不再被新请求冲掉** — `componentDidUpdate` 里 `_clearPendingImages()` 此前无守卫，`mainAgentSessions` 每个流式 tick 换新数组引用即触发清空；改为按会话 stable id 判身份（同会话的 in-place 末位替换/冷加载重建/分片 prepend 不再误清），仅真切会话/新会话/切视图时清空附件。Coverage: `chat-pending-images-guard.test.js`.

- feat(server): **新增 `CCV_BASE_URL` 云端反代公网 URL 配置** — 云部署端口被映射为 `https://host/arca/api/v1/session/{token}/...` 时，支持 `host/path`、`/path`、`scheme://host/path`、`//host/path` 四种写法：路径前缀驱动 HTTP/WS 剥前缀、`<base>` 注入、插件挂载与启动/二维码 URL（`{token}` 字面与编码请求形态都匹配，裸前缀按前缀根处理）；带 host 时并入 Host allowlist 并生成带 `?token=` 的对外链接（External 行/自动打开/二维码，scheme 显式 > X-Forwarded-Proto > 默认 https）；与 `CCV_BASE_PATH` 同设时 `CCV_BASE_URL` 优先。顺带修复：密码登录页在带前缀代理下提交路径错误、i18n 插值把 `{token}` 前缀二次替换、插件 cookie Path 未按编码形态派发。文档见 `docs/base-url.md` / `.zh.md`。Coverage: `base-url-lib.test.js`, `api-base-url.test.js`, `server-base-url-startup.test.js`, `base-path-lib.test.js`, `auth-lib.test.js`, `server-cli-mode.test.js`, `plugin-mount-prefixes.test.js`.

- fix(logs): **超大历史日志自动分片 + 手动逐片加载** — 单 session 的主会话 user prompt 超过 2000 条时，写侧在请求边界（无 in-flight + 写队列空闲）把当前内容收进该 session 自己的 `parts/<N>/` 子目录并开新活跃骨架续写（切点落在完整「用户提问→agent loop」段边界，journal seq 连续，meta 身份/leader/cwd 继承；session 仍是一个文件夹，拷贝/下载/删除整体生效）；冷加载/启动默认只读最新分片，旧分片由客户端/web 顶部「加载更早历史」按钮按 seq 游标逐片 prepend 加载。修复 653MB 单日志导致重启卡死、日志刷不出、输入框卡顿。删除整 session 连同全部历史。Coverage: `v2-shard-manager.test.js`, `v2-shard-routes.test.js`.

## 1.9.11 ~ 1.9.20 版本汇总

- fix(server+web): **SDK 卡死回合按活性探活判死** — 移除 25 分钟静默强制结算（会误杀合法多小时工具回合）；回合静默超时后改为对 CLI 控制面发探活，连续无应答才判死：标记可疑代际、下次发送时按会话 id 懒重建（不打断可能仍在跑的子进程），并报可重试的 turn-stuck。审批 pending 视为存活不探活；丢失 result 与 Stop 后未应答也在下次发送时重建。Coverage: `sdk-manager-query.test.js`, `sdk-session-state.test.js`.

- fix(server+web): **切回工作区恢复待审批 ask/perm + 长回合 Stop 常显** — attach 重放从仅 plan 扩为全量，前端给 ask/perm 补视图守卫防跨工作区弹错；服务端回合活跃时按固定间隔广播 sdk-session-state 心跳并在 attach 时按视图重放，前端增加实例过滤并透传 `turnActive`，长工具回合 Stop 按钮不再消失。Coverage: `server-sdk-attach-replay.test.js`, `sdk-session-state.test.js`, `stop-button-turn-active.test.js`.

- feat(server+web): **502/网络错误内联重试反馈** — CLI 重试时即在出错消息后内联显示「正在重试 N/max」；重试耗尽或回合卡死后出现「重试」按钮，点击从断点续跑当前中断的生成（不重发原文），成功后提醒条消失。Coverage: `sdk-retry-inline.test.js`(server+web), `chat-synthetic-retry-prompt.test.js`.

- fix(server+web): **WS 断开发送不再静默丢消息** — WS 未 OPEN 时提示「发送失败」并保留草稿；服务端发送失败改上报并定向回发起方（不全局广播）。Coverage: `send-failed-feedback.test.js`, `sdk-manager-send-failure.test.js`.

- fix(server+web): **审批 hook 超时 + SSE 慢重连 + off 模式流看门狗** — 审批类插件 hook 加 15s 超时，超时回落正常审批弹窗；SSE 重连预算耗尽后每 30s 慢重连并提示；off 模式 LLM 响应流加空闲看门狗（默认 5 分钟，可配 0 关闭）。Coverage: `plugin-loader.test.js`, `sse-slow-reconnect.test.js`, `proxy-stream-idle-off.test.js`.

- fix(server): **修复 target 模式经 /api/file-content 保存「新文件」必 403** — 写路径的 containment 检查走 `isPathContained`，其内部 `realpathSync(target)` 对不存在的叶子必 throw → 误判 outside-view-root 403。现对不存在的叶子容忍：realpath 最近存在祖先后重建路径并做纯前缀比对（root 已 realpath）；已存在文件仍走严格 realpath，越权新建（`..` 逃逸、symlink 指出 root）仍 403。Coverage: `api-target-files-fs.test.js`.

- fix(web): **修复 WS 重连同 id 的 SDK plan 弹窗被重新弹开** — `AppBase._setApprovalKind` 的同 id 守卫有盲区：WS 闪断把 pending 清成 null，重连 replay 同 id 时 prevId=null≠nextId，守卫失效、误清该 id 的 dismiss，把用户已最小化的审批弹窗重新弹开。现把 dismiss 清除策略抽为纯函数 `shouldWipeApprovalDismissal`：null→id 过渡不清 dismiss，仅真·新 id 替换旧 id 才清。Coverage: `approval-dismissal.test.js`.

- fix(web): **ApprovalModal ptyPlan fallback 接入自动审批倒计时** — fallback（transcript 卡片未挂载/滚出视口时）此前硬编码 `planAutoApproveCountdown={null}`，服务端自动审批在后台静默触发、弹窗无倒计时也无取消入口。现由 SDK pending payload 自带的 `autoApproveAt`（wall-clock 截止时间）经 `planFallbackCountdownDeadline` 派生倒计时并显示取消按钮；PTY 计划无截止时间、保持无倒计时，与内联卡片一致。Coverage: `plan-fallback-countdown.test.js`.

- fix(web): **「最新回复」与对话末条重复时整块隐藏** — 当最后一轮回复已回显进对话消息、且与「最新回复」为同一轮（text 正文一致且 tool_use id 序列一致）时，不再重复渲染「最新回复」模块；仅当 LR 不独占任何待审批交互卡片时才隐藏，未回显进对话的最新回复仍正常显示。Coverage: `lr-duplicate-text.test.js`.

- fix(web): **SDK 模式 Plan 审批改用独立 plan 卡片弹窗** — ExitPlanMode 审批复用 PTY 的 planModeBox 卡片样式 + 全局 ApprovalModal 弹窗（批准 / 批准并修改（带反馈）/ 拒绝 + 自动审批倒计时），与权限审批面板彻底分离，不再渲染成权限样式；移除底部权限样式的 SDK plan ToolApprovalPanel（桌面 + 移动端）。决议仍走 sdk-plan-answer 协议不变，PTY 击键通道保持 !sdkMode 硬门控。卡片兜底：plan 弹窗在 transcript 卡片未挂载时（帧先于 transcript / toolUseID 缺失 / scheduled-task）也会渲染可操作的审批表单，不再空体卡死。Coverage: `sdk-plan-approval-guard.test.js`, `plan-auto-approve-runtime.test.js`.

- feat(web+server): **CLAUDE.md / skill 文件浏览器弹窗支持右键菜单与预览编辑** — 此前该弹窗（target 模式）整体只读，右键退化为浏览器原生菜单。现接入与文件资源管理器同一套右键菜单（在系统中展示 / 在终端中打开 / 新建文件 / 新建文件夹 / 复制路径 / 复制相对路径 / 重命名 / 删除），并放开文件预览的内容编辑保存。新增 `/api/target-*` 写路由，从 target 身份服务端重新解析导航根（admin+同源校验、realpath 容器内校验、符号链接拒绝、`isWriteAllowed` 写策略兜底 ~/.claude 凭据/敏感前缀目录/LOG_DIR/备份目录，rename/delete 均做子树扫描防止绕过）；OS「在系统中展示/在终端中打开」逻辑抽取为共享 helper 供项目与 target 路由复用；拖拽 / 上传 / 移动仍保持只读。Coverage: `api-target-files-fs.test.js`, `branch-lib-file-access-policy.test.js`, `file-context-menu.test.js`, `file-context-menu-actions.test.js`, `file-browser-modal.test.js`, `external-folder-targets.test.js`.
- fix(web): **SDK 模式打开 scratch 终端不再隐藏对话输入框血条** — 血条 portal 宿主的显隐门控与输入框早退改为同一豁免，SDK 模式下血条始终跟随对话输入框、与 scratch 终端开合无关；PTY 模式终端打开时血条仍迁移到终端工具栏。Coverage: `sdk-context-blood-bar.test.js`.

- feat(web): **UltraReview 默认文案模版重写** — 预置 `UltraReview` 的实际默认 prompt（`ui.preset.codeReview5.desc`，18 语言）与 codeExpert UltraPlan 模版的审查段同步更新：用带 name 的 Agent teammate 组队（不再依赖 TeamCreate/TeamDelete）、多仓库分任务、修复 P0/P1 并辩证修复 P2（特殊项用 AskUserQuestion 咨询）、完成后逐个通知 teammate 退出。Coverage: `ultraplan-templates.test.js`, `builtin-presets.test.js`.
- fix(server+web): **计划/权限自动审批倒计时下沉到服务端** — 倒计时从请求到达起算（服务端在用户设定 N 秒上加 1s 兜底），客户端未打开、断连或后台标签节流时也能按时自动批准；客户端「取消自动审批」会销毁服务端计时器并保持待手动审批（权限新增 `perm-hook-auto-cancel`，计划的 `sdk-plan-auto-cancel` 从纯转发改为真实取消）；重放帧携带服务端截止时间与取消状态，重连后显示剩余时间而不是重置满额；客户端倒计时改为 wall-clock 驱动。行为变化：未查看的工作区的待审批请求现在也会按设定自动批准；安全底线：npm publish 与无人值守计划任务（scheduled-task）不走服务端自动批准。PTY 计划（按键注入）仍为客户端路径。Coverage: `auto-approve.test.js`, `sdk-manager-auto-approve.test.js`, `api-ask-perm-extra.test.js`, `server-ws-branches.test.js`, `deadline-countdown.test.js`, `plan-auto-approve-runtime.test.js`, `permission-controller.test.js`.
- fix(server): **SDK perm/ask 审批帧补 instanceKey + sdk-plan-answer 仅在真正解决后广播** — 多实例视图下权限/提问重放不再因缺 instanceKey 被丢弃（断连后倒计时不再丢失）；`sdk-plan-answer` 对失效/未知 id 不再误关其他端的计划弹窗。Coverage: `branch-server.test.js`, `server-cli-mode.test.js`.

- chore(server): **kimi-k3 内置 system prompt 新增「不擅自安排真实环境验证」约束** — 在 `Deliver exactly what was asked and nothing more` 之后追加一条规则，明确要求仅在用户主动提出时才安排部署核查、live E2E、手动 smoke 等真实环境验证步骤。Coverage: `system-prompt-snapshots.test.js`.

- fix(web): **「追加中…」标签并入用户气泡时间行，派发成功后立即清除占位** — 排队消息「立即追加」的乐观占位改为紧跟用户消息时间戳行内显示，不再单独挂在气泡下方；服务端把该消息移出排队快照（即已接受派发）后立即撤下占位，文本回执改为扫描全部可见会话并按全部会话聚合基线，另加 30s 客户端兜底，修复固定/附着视图下占位要刷新才消失的问题。Coverage: `optimistic-queue-message.test.js`, `optimistic-queue-chat.test.js`, `queue-bubbles.test.js`.

- feat(web+server): **CLAUDE.md 与 Skill 目录快捷浏览** — CLAUDE.md 弹窗标题及用户级、项目级、插件 Skill 名称左侧新增文件夹入口，桌面与移动端均可打开对应目录的只读文件浏览器；项目内从项目根目录导航，项目外从 `~` 导航，内置 Skill 不显示入口。Coverage: `api-target-files.test.js`, `external-folder-targets.test.js`, `file-browser-modal.test.js`, `file-open.test.js`.

- fix(server): **加固 target-files 与 skill 变更接口安全边界** — `/api/target-files` 增加 admin 与同源校验,导航深度限制 32 段、单目录条目上限 5000,祖先链构造避免重复扫描并消除 `..` 伪路径;`~/.claude` 子树的 settings 备份、prompt 历史、项目 transcript、shell 快照、文件历史、粘贴缓存按目录前缀纳入拒读清单(projects/<id>/memory 仍允许);`editorSession` 写路径需 admin 校验;EACCES/ELOOP 等 errno 映射到正确的 4xx 状态码;插件 skill 根校验跟随 `CLAUDE_CONFIG_DIR`;`targetNavigation` 增加 allowlist 兜底根,修复「看得见点不开」;Skill toggle/delete 按当前查看项目/实例解析,避免多视图下误操作绑定项目同名 skill;FileBrowserModal 刷新/重开清空在途请求。Coverage: `api-target-files.test.js`, `api-files-content.test.js`, `external-folder-targets.test.js`, `file-browser-modal.test.js`.

- fix(web+server): **SDK 模式支持 Plan 自动审批** — 与 PTY 共用倒计时、立即免审批及取消行为，桌面与移动端均可使用；按当前工作区/实例隔离审批，视图切换可恢复，取消跨客户端同步；普通工具权限保持不变。Coverage: `plan-auto-approve-target.test.js`, `plan-auto-approve-runtime.test.js`, `plan-approval-panel.test.js`, `sdk-plan-approval-guard.test.js`, `resume-history-menu.test.js`, `branch-server.test.js`, `sdk-manager-query.test.js`.

- test(server): **稳定终端回退用例** — 预热测试脚本首次执行，按增量捕获验证 `gnome-terminal` 缺失后的 `konsole` 回退，避免全量并行时首次执行扫描超过固定等待窗口。Coverage: `branch-routes-files-fs.test.js`.

- fix(web+server): **恢复任务中插入的用户指令** — 「对话」按原始 JSONL 的队列附件及 wire 中的插入提示还原用户气泡，保持原始报文不变；排队气泡新增「追加中」禁用状态，发送失败恢复，队列快照按当前查看项目/实例隔离，避免重复提交。修复 SDK 打断补充文本在等长消息后续内容块中被漏记及与打断标记同块时被隐藏的问题，实时与刷新后均可恢复；「立即追加」点击后先在对话末尾显示待确认用户消息，真实记录到达后归并。Coverage: `queued-prompt.test.js`, `v2-transcript-normalizer.test.js`, `queued-prompt-display.test.js`, `chat-queue.test.js`, `sdk-manager-query.test.js`, `queue-bubbles.test.js`, `branch-server.test.js`, `v2-core.test.js`, `v3-assembler.test.js`, `content-filter-unit.test.js`, `optimistic-queue-message.test.js`, `optimistic-queue-chat.test.js`.

- fix(web+server): **完善排队消息恢复与发送状态** — 兼容 SDK 块数组提示的 Markdown 展示，避免增量对话重复用户气泡；清理失效终端的队列阻塞，严格隔离项目/实例操作，完善断连、失败及临时消息归并。Coverage: `optimistic-queue-chat.test.js`, `optimistic-queue-message.test.js`, `terminal-ws-attach.test.js`, `chat-queue.test.js`, `pty-manager-instance.test.js`, `sdk-manager-query.test.js`, `branch-server.test.js`.

- feat(web+server): **SDK 上下文用量合并进对话血条** — SDK 模式血条改用会话用量，弹层新增分类构成汇总、记忆与 Skill 总消耗及逐项消耗（SDK 未提供的记忆分文件使用内容长度估算）；桌面与移动端同步，PTY 保持原策略。原「网络 → 上下文用量」面板与网格保留；用量请求按项目/实例隔离，清空后等待新快照恢复。Coverage: `context-usage-view.test.js`, `sdk-context-provider.test.js`, `sdk-context-blood-bar.test.js`, `sdk-context-usage-tab.test.js`, `api-project-memory.test.js`, `sdk-context-route.test.js`, `sdk-manager-query.test.js`, `sdk-session-registry.test.js`, `ws-instance-isolation.test.js`.

- fix(web): **修复 Git commit 不刷新「GIT 变更」面板** — 将 commit 纳入变更命令识别，成功后自动刷新文件与 Git 变更。Coverage: `commandValidator.test.js`, `tool-file-change-controller.test.js`.

- fix(web): **修复上下文用量配色与展开滚动** — 条形图、图例和上下文网格按分类使用一致的可读颜色，区分部分填充与空闲格子；展开详情后可滚动查看全部内容。Coverage: `context-usage-view.test.js`, `sdk-context-usage-tab.test.js`.

- fix(web): **SDK 会话按轮次恢复 thinking** — 将主请求响应中的思考内容关联到对应 assistant 消息，避免后续响应覆盖后丢失；保留签名与现有工具/审批去重，最新响应未返回 thinking 时不回填旧内容。严格校验 producer/carrier 时序与会话归属，修复冷加载、重连、混合 epoch 和项目切换裁窗后的错挂或丢失；减少无候选会话的重复扫描。Coverage: `response-thinking.test.js`, `response-thinking-chat.test.js`, `view-state-cache.test.js`.

- fix(web+server): **文件浏览器写操作跟随当前查看项目** — 创建、重命名、移动、删除、导入、保存、下载及 HTML 预览（含相对子资源）均携带项目/实例参数，不再误写启动项目；切换项目时清空文件弹窗缓存；保留 realpath 边界与编辑器会话兼容。修复大小写重命名、Windows 文件占用重试及 Linux 终端启动异常处理。Coverage: `files-view-write.test.js`, `file-context-menu-actions.test.js`, `html-preview-scope.test.js`, `chat-file-open-scope.test.js`, `api-files-fs.test.js`, `api-files-content.test.js`, `file-move.test.js`, `files-import.test.js`, `file-open.test.js`.

- fix(web+server): **k3/k4 系列模型识别为 Kimi** — 头像、厂商与上下文窗口规则兼容裸名称、点号/连字符后缀及窗口后缀，包括 `k3.1-pro`、`k3.1-pro-highspeed`；`k30`/`k3pro` 保持未知模型。Coverage: `helpers-unit-a.test.js`, `context-rules.test.js`.
- fix(system-prompt): **Kimi K3 提示词兼容 k3 系列别称并避免误用 Claude API 专属技能** — `k3.1-pro`、`k3.1-pro-highspeed` 等点号/连字符后缀、大小写及 `[1m]` 形式均命中 K3 的内置或用户自定义提示词，`k30`/`k3pro` 不误命中；在技能选择入口跳过 `claude-api` 及展示名 "Building LLM-Powered Applications with Claude"，模型名称、Logo、别名与上下文窗口分类属于本地代码任务，即使 Claude Code 自动推荐也不加载该技能。Coverage: `builtin-model-prompts.test.js`, `model-system-prompts.test.js`, `system-prompt-files.test.js`, `system-prompt-builder.test.js`.
- test(server): **修复 resume-route 测试环境隔离** — 显式选择 PTY 模式，避免继承 ccv 的 SDK 环境；补齐 resume 注入的 anchor-aware writer 依赖。Coverage: `resume-route.test.js`.

- feat(server+web): **新增「设置定时任务」** — 「+」菜单（聊天输入栏与终端工具栏）新增定时任务管理弹窗：按预设（每小时/每天/工作日/每周）、自定义 cron 或一次性时间，到点把一条 prompt 注入当前活会话，或新建独立 headless SDK 会话运行。任务定义与调度状态持久化在 `preferences.json`（`scheduledTasks` 键，经 strict 写 + GET/POST/fork 全路径剥离 + 文件 API/IM 拒读拒写），运行历史独立存 `scheduled-task-runs.json`（每任务最近 20 条，claimRunId 幂等去重）；服务端 10s tick 调度、跨进程文件锁认领防重复、重启/睡眠后 7 天内补跑最近一次；支持 Run now、暂停/恢复、删除（独立会话任务可跳转对应会话）。首个任务空态直接显示表单；有任务后列表显示且新建按钮移至标题；标题去掉项目后缀；调度占位提示改为提交时校验提示；PTY 模式隐藏执行方式、新建态隐藏启用开关、无运行历史不显示历史区。Coverage: `cron.test.js`, `schedule-model.test.js`, `scheduled-task-store.test.js`, `scheduled-task-scheduler.test.js`, `scheduled-task-executor.test.js`, `scheduled-task-routes.test.js`, `scheduled-task-runs-store.test.js`, `sdk-manager-ephemeral.test.js`, `schedule-description.test.js`, `schedule-i18n.test.js`, `schedule-modal-anchor.test.js`, `json-store.test.js`, `file-access-policy.test.js`, `api-preferences-gap.test.js`, `project-prefs.test.js`, `im-deny.test.js`.

- fix(web): **输入框渐变背景右侧留出滚动条出血** — 对话区底部悬浮输入栈的渐变背景此前全宽绘制，盖住了消息列表右侧垂直滚动条。现通过 ResizeObserver 实时测量滚动容器的 classic scrollbar  gutter 并写入 `--chat-scrollbar-width`，渐变用 `background-size: calc(100% - var(--chat-scrollbar-width, 0px))` 在滚动条左侧停住；overlay 滚动条（macOS/移动端）测量为 0，保持原有全宽渐变。Coverage: `floating-input-stack.test.js`.

- fix(web): **输入建议 ghost 两行截断并撑起输入框** — 长建议此前以绝对定位溢出覆盖底部工具栏（麦克风 / 血条 / Tab 提示 / 发送）。现 ghost 两行截断并显示省略号；建议超过一行时输入框以两行高度托底，兜底裁剪保证任何情况下都不再遮盖工具栏；语音 interim 预览改为跟随输入框高度（`max-height: 100%`），避免被裁剪首行；`resizeChatTextarea` 测量时临时摘除 min-height 地板，修复 ghost 消失后框体残留两行高度到下一次按键。Coverage: `chat-ghost-clamp.test.js`.
- feat(web): **代理热切换芯片迁入对话输入框右下** — 芯片（含 SDK launch-model fallback）从 PC header 移到 [对话] 输入栏操作提示右侧、发送按钮旁；PTY 模式终端打开时（输入栏让位）芯片回到 header 原位置作后备，保证入口不消失；iPad 在 pad 视图下首次获得该芯片（默认 iPad 仍走手机布局，入口为汉堡菜单）；纯手机端布局不变。header 槽位平时不再常驻芯片（仅 PTY 终端打开时作后备），header/菜单的 ProxyModal 入口保留；Electron 原生 tab 模式不显示该芯片。Coverage: `proxy-chip-label`, `sdk-model-wiring`, `sdk-model-chip`.

## 1.9.1 ~ 1.9.10 版本汇总

- feat(server+web): **目录形态服务插件 + 远程 React 组件面板** — 插件系统从单文件 hook 扩展为目录形态（plugin.json）：`service.mjs` 以独立子进程运行 HTTP/WS 服务并挂载在主端口 `/plugins/<name>/*` 下；完整 activate/deactivate/onError 生命周期与热装载（`/api/plugins/reload` 单飞）；崩溃退避自动重启与孤儿清理。面板为远程 React 组件热挂载（非 iframe）：`window.CCV.registerPanel` 握手 + 共享宿主 React/antd，桌面 Modal / 移动全屏 overlay 渲染，`GET /api/plugin-panels` 清单驱动动态菜单。新增 `POST /api/plugins/restart`、`DELETE /api/plugins?dir=`；upgrade 改造为统一路由表；顺带修复畸形 Host 头可致进程崩溃的现有面。管理写接口与 `/api/local-url` 加 admin+同源闸（反代按 `X-Forwarded-Proto` 校 scheme）。三方文档见 `docs/plugin-services.md` / `.zh.md` + 面板构建模板。Coverage: `plugin-loader-service`, `plugin-service-manager`, `plugin-host`, `plugin-proxy`, `plugin-runtime`, `plugin-panels`, `plugin-manager-dir`, `plugin-service-integration`, `plugin-spawn-test-guard`, `same-origin`, `api-local-url-guard`, `panel-loader`, `plugin-panels-util`, `plugin-panel-host`.
- feat(web): **「AgentTeam」菜单标签改名「快捷指令」** — 终端四芒星菜单与对话输入面板 (+) 菜单的级联行标签统一改名；各 locale 按「快捷提示词」语义本地化（en: Quick Prompts、ja: クイックプロンプト、de: Schnellprompts 等），非字面直译。
- feat(web): **终端工具栏上传收纳进四芒星快捷菜单** — 终端底部工具栏独立的上传圆钮移除，「上传文件」改为四芒星菜单顶部菜单项（级联行样式），与对话输入面板 (+) 菜单行为对齐；hidden file input、`handleFileUpload`、pending-images / WS `image-upload-notify` 链路不变。Coverage: `upload-terminal-plus-menu.test.js`.
- fix(server): **`[ccv:*]` 诊断日志默认静默，仅 `CCV_DEBUG=1` 时打印** — server 端全部 `reportSwallowed` 经新增 `server/lib/error-report.js` 门控包装转发 core，未开启时零 console 输出（上游挂掉/网络抖动等可恢复错误不再刷 `[ccv:proxyRetry.single-fetch]` 之类的告警）；web 前端不受影响。Coverage: `server-error-report.test.js`.
- fix(web+server): **SDK 模式回合/查询错误渲染进对话** — SDK 出错（回合 result 错误、query 死亡/构建失败）此前只有瞬时 toast，对话里看似挂起。现对话尾部持久渲染错误行：相同错误合并计次 ×N（上限 3 条、带时间戳），发送新消息/切工作区/切视图/换会话时清除；toast 保留并与行同按工作区/实例 scope。query 级错误帧补 cwd/sessionId/instanceKey 路由元数据，route-failure 帧补 project 键，修复多工作区错误串台。Coverage: `sdk-manager-query.test.js`, `sdk-session-registry.test.js`, `cli-sdk-error-frame.test.js`, `sdk-error-dialogue.test.js`, `ws-instance-isolation.test.js`.

- fix(web+server): **`/` 技能菜单与 SDK 面评审修复** — 收敛 supportedCommands 为纯 skill（按 init.skills 白名单过滤掉 /clear /model 等 TUI 内置命令）；空命令面回退 /api/skills；修复 SDK attach 切换工作区后重发 sdk-skills 的死代码（移到 return 前）；修复刷新/视图恢复时延迟初始化误清技能面的 reset 竞态；/api/skills 失败 5s 冷却后可重试；移动端菜单字号做 0.6 zoom 补偿；抽 `utils/projectKeyFromCwd` 统一前端 cwd→key 消毒（修 AppBase session-state 对 CJK/空格工作区的误判）；SDK 模式隐藏不生效的「Plan 自动审批」行。Coverage: `sdk-manager-query.test.js`, `project-key-from-cwd.test.js`, `sdk-plan-approval-guard.test.js`, `resume-history-menu.test.js`.
- fix(web): **修复 SDK 模式 plan 审批卡死** — SDK 模式下 cliMode 同为 true，导致 PTY 计划审批卡片/全局弹窗被一并激活，其「批准」发送的 PTY 击键被服务端 SDK 通道丢弃，SDK 会话空等至 5 分钟超时。现将 PTY plan 卡片、全局弹窗与「Plan 自动审批」全部按 `!sdkMode` 门控，SDK 模式只留底部 sdk-plan-* 审批面板。Coverage: `sdk-plan-approval-guard.test.js`.
- feat(web): **桌面文件上传收纳进 (+) 菜单** — 聊天输入栏独立的桌面上传圆钮移除，「上传文件」改为 (+) 菜单顶部菜单项（级联行样式），与移动端行为对齐；粘贴/拖拽上传链路不变。Coverage: `upload-plus-menu.test.js`.
- feat(web): **输入 `/` 弹出技能菜单** — 聊天输入框输入 `/` 弹出分组列表（个人技能 / 内置技能），带名称、参数提示与描述；↑↓/hover 高亮，Tab/Enter/点选把 `/skill-name ` 填入输入框待补参数（不直接发送），Esc 或点外关闭。数据源：SDK 模式由服务端 `system/init` 后调 `supportedCommands()` 广播 `sdk-skills` 帧（含描述，随 WS 重连回放，按 cwd/instanceKey 路由防多工作区串台）；PTY 模式、SDK 首次发消息前、拉取失败时回退 `/api/skills`。发送时 slash 命令始终保持在消息开头（图片路径排其后）。新增 `utils/slashCommandMenu.js` 纯函数 + `SlashCommandMenu.jsx` 组件 + i18n keys `ui.slashMenu.*`（×18 locales），替换旧的只读 `sdkSlashHint` 提示条。Coverage: `slash-command-menu.test.js`, `sdk-manager-query.test.js`, `new-ui-i18n.test.js`.

- fix(server): **权限自动审批覆盖目录外 Read/Glob/Grep** — 新增 `PermissionRequest` hook 处理越过启动目录的读取/ glob / grep 权限提示。`perm-bridge` 对目录内 `Read`/`Glob`/`Grep` 直接放行，目录外不再强行 allow（避免被 Claude Code ask 规则覆盖），改由新注册的 `PermissionRequest` hook（`perm-request-bridge.js`）在弹窗前查询当前项目 `autoApproveSeconds`，开启自动审批时静默返回 `allow` + `updatedPermissions.addDirectories` 会话级目录信任；未开启时正常弹窗。SDK 模式对齐返回 `allow` + `addDirectories`。PTY 模式 `ExitPlanMode` 保持静默放行，避免与既有计划审批卡片冲突。Coverage: `perm-bridge.test.js`, `perm-request-bridge.test.js`, `branch-routes-ask-perm.test.js`, `ensure-hooks.test.js`, `sdk-manager-query.test.js`.

- feat(web): **会话区顶部条磨砂玻璃化** — RoleFilterBar 与 TaskProgressHud 改 `var(--bg-glass)` + `backdrop-filter: blur(20px) saturate(180%)`；RoleFilterBar 浮到消息列表上方，滚动区向上铺垫 + 41px 等高 padding 补偿；role chip 加实体 `var(--bg-surface)` 底色。
- feat(web): **「当前在用 Skill」按作用域分行展示** — 血条弹层的 skill chip 列表按来源拆为「全局 Skill」/「项目级 Skill」/「插件 Skill」三行（`user`→全局、`project`→项目级、`plugin`→插件），每行带作用域标签；fsSkills 数据未就绪时回退到原有单条合并行。新增 `groupActiveSkillsByScope()` 纯函数，`mergeActiveSkills()` 返回值新增 `source` 字段，新增 i18n keys `ui.skillScopeRow.*`（×18 locales）。Coverage: `skill-display-name.test.js`, `new-ui-i18n.test.js`.
- fix(web): **文件树行高不再被压缩抖动** — `.treeItem` 补 `flex-shrink: 0`，展开大量目录时行高/行距保持恒定 26px，溢出由滚动条承担而不是被 flex 算法等比压缩。

- fix(sse): **WS-mux 冷启动 queue-overflow 修复** — 刷新后对话空白的根因：`perMessageDeflate` 让 `ws.bufferedAmount` 计入 Node 进程内 zlib 队列（数据未进 TCP 已计数），背压闸门误判「客户端慢」开始入队，ping 也被卷入，队列单调增长至 8MB 上限后以 `1011 queue-overflow` 杀连接，看门狗死循环。现禁掉 mux 的 perMessageDeflate（SSE brotli 路径不受影响），队列安全网 8MB→32MB（cc-viewer 项目自身 ~11MB v3 冷启动已超旧上限）。前端 `wsMuxTransport` 与 `_onChannelHeartbeatTimeout` 留 `[ws.mux.diag]` 临时探针，真机确认后清除。Coverage: `ws-mux.test.js`.
- fix(sdk): **SDK 多工作区支持单独关闭并按实例精确加载文件** — 每个 SDK 工作区使用 cwd 稳定实例标识，header 可直接 × 关单个会话且不影响其他工作区；同名工作区的文件树、统计、搜索与冷加载按实例/cwd 消歧，不再频繁报 `ambiguous project name`，消息、中断与队列操作也精确路由到当前工作区。Coverage: `sdk-session-index.test.js`, `sdk-session-registry.test.js`, `live-processes-close.test.js`, `resume-route.test.js`, `view-root.test.js`, `view-routes-project.test.js`, `events-instance-live-empty.test.js`, `events-samename-cwd.test.js`, `sdk-workspace-anchors.test.js`.

- feat(sse): **对话实时通道改为「单条 WebSocket 多路复用」，SSE 自动降级兜底** — 每作用域原本各占一条常驻 SSE 连接，受浏览器 HTTP/1.1 每域约 6 连接上限挤压。现把对话通道迁到一条共享 `/ws/mux` WebSocket：每条逻辑流按 `streamId` 复用同一连接，HTTP 连接压力自此解除（应用层 maxChannels=3 暂不变，抬上限留待后续）。SSE 完整保留为兜底：握手失败/无 `/ws/mux` 路由（旧服务端）时回落同一 URL 的原生 EventSource（携带 since/cc 游标）；运行中断线先按预算重连 WS，耗尽则交还通道管理器用新游标重建。数据不丢、用户无感知；瞬时抖动只重连不永久降级，能力缺失才页级回落（刷新重探）。服务端发射面经 sink 抽象泛化（WS 逻辑流伪装成 SSE res 入 `clients`，广播/过滤零改动），`serveEventStream` 抽为 SSE/WS 共享的唯一播出实现，单工作区两者帧载荷逐字节一致。~~WS 握手开启 `perMessageDeflate`（ws 内建、无新依赖）补上相对 SSE brotli 的压缩差距~~（该决定随后在 1.9.6 的 queue-overflow 修复中被反转——见 1.9.6 条目）。顺带修复桌面端增量 URL 同连重放的视口截断（`_onLoadEnd` 合并放宽为「基线非空即合并」）。Coverage: `ws-mux.test.js`, `ws-mux-equivalence.test.js`, `ws-mux-channel.test.js` + 既有 SSE/通道回归网。

- feat(web): **汉堡菜单「钉住」持久化迁移到 preferences.json** — 权威源从浏览器 localStorage(`ccv_pinnedMenuKeys`,JSON 字符串)迁到服务端偏好 `pinnedMenuKeys`(真数组,顺序=钉住先后),跨浏览器/设备一致,并随「项目独立配置」fork 跟随项目作用域(默认参与 fork,POST 浅合并宽容落盘,服务端零改动)。首启一次性迁移:preferences 缺该键而 legacy localStorage 有值时写回并清理旧键;服务端已持有权威数组(含空数组)时直接清理遗留旧键,防死数据复活。初值不用 legacy 乐观种子、恒从空开始等权威水合(pins 晚一个 RTT 出现),杜绝陈旧种子覆盖他端 pin;水合窗口内用户已 toggle 时,迟到的初始 GET 不回退其操作(`_pinnedTouched` 闩锁 + `_prefsHydrated` 门控,用户 POST 落盘确认后才开闸;该 POST 对服务端当前值为整数组 LWW 覆盖,窗口仅一个 RTT,为已接受的取舍),全部写回(含迁移 POST)经 `_persistQueue` promise 链串行化(服务端整数组 LWW,乱序到达会丢 pin)且链前置 `.catch` 自愈(单次拒绝不毒化后续写入);GET 失败按 `logDir` stamp 判别(401/403 错误体非空不误判),保留现状不清旧键;写失败按 `_saveClaudeExecutable` 先例 refresh 收敛,无 toast、无新 i18n。日志模式(isLocalLog)统一走 preferences,不再保留 localStorage 双轨(避免迁移清理后日志视图 pins 永久为空)。cDU 新增 props.preferences 同步通道(fork toggle/refresh 后 pins 跟随,`sameKeys` 内容比较防更新环),sCU 白名单补 `preferences`(修复 render 已消费的现存漏网)。Coverage: `pinned-menu.test.js`, `pinned-menu-prefs-migration.test.js`.
- feat(sse): **多工作区并发改为「每工作区一条常驻独立 SSE 通道」** — 原「一条连接按查看作用域撕了重建」在多工作区并发下让 spinner/streaming/任务清单/血条/打字机等「特殊状态」跨工作区纠缠。服务端：streaming/turn 状态由进程级单例改为按 scope 键控的 Map（bound 归一化为 `''` 哨兵），`turn_end`/`task_update`/`stream-progress`/`session_pin`/`workflow_update` 全部按 scope 路由（hook 负载统一经 sid→cwd→bound 解析器定 scope；stream chunk 的 project 过滤原是投射错误的死代码，本次顺带真正生效——这是唯一的非等价点）。前端：AppBase 的单 EventSource 换成 `createChannelManager`——每作用域（bound/project/project+instance/sid）一条常驻通道（上限 3 条规避 HTTP/1.1 连接上限），渲染视图只从「渲染中通道」的独立 vm 取数，切回暖通道瞬时渲染零网络零遮罩。单工作区下只剩一条通道、一个状态桶，行为与旧版等价。
- feat(ui): **小终端(scratch)按工作区分组并伴随视图切换** — 每个查看中的工作区拥有独立 scratch tab 组:切走隐藏、切回恢复(服务端 PTY 保活 + outputBuffer 重放重建画面);shell 启动目录改为当前查看工作区(WS `?project=&instance=` → `resolveViewRoot` + realpath 归一);不可解析/歧义/超配额经 toast fatal 帧停重连(配额满需切换工作区或关闭其他 tab 释放);服务端 PTY 按 `(id, cwd)` 复合键隔离、配额改每工作区 16/全局 64、`maybeReap` 加身份校验;tab 列表与激活项改按工作区键存储(同名双实例按 `project\x00instance` 区分),启动 pending 桶独立键、其 tab 在首个工作区解析前不连接不 spawn(杜绝刷新遗留 bound-root 孤儿),首个工作区按 named>legacy>pending merge(命名组恒赢,旧全局键同点认领不漂移);SDK scratchOnly 与 Mobile/iPad 穿透 viewProject/viewInstance;关闭某工作区/实例时连带 `killScratchForCwd` 回收其衍生 scratch 终端(裸 cwd + realpath 双候选 + 已删目录 realpath(parent) 兜底;同 cwd 双实例共享桶在仍有存活实例时不回收;spawn 竞态守卫),杜绝切走后残留的孤儿 shell。Coverage: `scratch-tabs-storage.test.js`, `scratch-workspace-switch.test.js`, `scratch-pty-manager-gap.test.js`, `server-cli-mode.test.js`, `live-processes-close.test.js`, `quick-settings-i18n.test.js`.
- feat(sdk): **SDK 模式改为「每工作区一个独立常驻会话」(按 cwd 多会话,对齐 PTY)** — sdk-manager 由单例重构为 `Map<path.resolve(cwd), Session>` 工厂闭包注册表,`_activeKey` 选当前会话;launch/新建工作区即在该 cwd 注册独立常驻会话并**切走不拆**(后台持续运行),切回懒重建并 resume 其 sessionId;发消息/中断/队列按 cwd(或 sanitized 项目名)anchor 寻址;每会话子进程注入 `x-ccv-project-dir:<cwd>`(对齐 PTY),transcript 按 cwd 分流不串写;cwd 标记的 WS 帧只推给正在看该工作区的连接,重连 replay 同滤。header `/api/live-processes` 把每个 SDK 会话以 `kind:'main'` 真实条目列出(可切换、不可 × 关),修复「SDK 模式 header [+] 首次新建工作区后项目名塌缩只剩新项目」。launch 注册新会话用进程级 launch 配置模板(`setSdkLaunchConfig`),新工作区会话才有代理 env/transcript 分流;workspacesStop 一并 `stopSession()` 回收全部 SDK 会话。Coverage: `sdk-session-registry.test.js` + 既有 sdk-manager 系列。
- fix(ui): **对话 loading 覆盖整个回合,本地工具执行期不再误熄** — 原信号粒度是单个 API 请求,两次调用间隙跑本地工具时 spinner 熄灭,像任务已结束。新增回合级 turnActive:PTY 由 UserPromptSubmit hook 亮起、Stop hook 原始 POST 到达即灭(不等 10s 语音防抖)、停止按钮/终端 Esc(嗅探「Request interrupted」条目)主动灭;SDK 转发 CLI 原生 `session_state_changed`(注入 `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1` 解锁),push→running / result→idle / 中断·死亡→idle 全版本兜底;帧带 cwd 按工作区路由、前端按查看会话过滤,多工作区不串扰。灭灯改为回合级信号把关 2s 防抖,亮灯时机不变;hook 缺失精确退化旧行为;30s 双无(无 API 活动且无回合级信号)自调度陈旧兜底防卡死;多工作区切换双端复位。行为变化:工具间隙按 Enter 转为入队。Coverage: `turn-active.test.js`, `cli-sdk-session-state-env.test.js`, `turn-active-gating.test.js`, `sse-connection-gen.test.js`, `api-events-gap.test.js`.
- fix(web): **修复两个 SDK 面板的无限拉取环** — `SdkMcpStatusTab` 与克隆母版 `SdkContextUsageTab` 改用 `useReducer` 驱动面板状态（dispatch 身份恒定）,消除 `useState+useCallback([detail,status])` 导致的「成功拉取→dispatch/load 身份变更→挂载 effect 重跑→再次 load()」无限自旋（~1 请求/RTT，且服务端每轮向所有 WS 客户端广播）。新增 `sdk-panel-stable-dispatch.test.js` 源契约防回归。
- feat(sdk): **SDK 模式新增「MCP 状态」面板 + sdkModel 模型 chip** — ① 接通 `mcpServerStatus()` 控制请求：新增 `GET /api/sdk-mcp-server-status` 按需拉取（身份守卫防代际串扰 + 10s 超时防楔 + 数组守卫反转，空数组 `[]` 为合法"无 MCP 服务器"），详情面板新增 SDK-only「MCP 状态」标签页按 server 列出连接状态徽标/版本/工具数/failed 错误文本（按需拉取 + WS 重连回放 + 切会话清帧，不挂回合触发器——MCP 状态不与回合相关）。② `sdkModel` 死状态接通渲染：SDK 启动模型提升到 AppBase，在 AppHeader 代理热切换 chip 槽位作回退展示（热切换优先——仅官方 Default、代理 chip 不渲染时露头，只读不可点击）。Coverage: `sdk-manager-query.test.js`, `sdk-mcp-status-route.test.js`, `mcp-status-view.test.js`, `sdk-mcp-status-tab.test.js`, `mcp-status-i18n.test.js`, `sdk-model-chip.test.js`, `new-ui-i18n.test.js`.
- docs(readme): **同步 17 个翻译版 README 的 SDK 段** — `ccv -SDK` 笔误改 `ccv --sdk`，"no terminal panel" 改为承认 Header 的 scratch 多 tab 终端存在（对齐 c05d409e 的英文版修正）。
- feat(sdk): **SDK 模式新增「Context 用量」面板** — sdk-manager 回合结束/compact 后经 query control 请求拉取上下文用量并广播 `sdk-context-usage`(快照随 WS 重连回放、切会话广播清帧),新增 `GET /api/sdk-context-usage` 按需拉取;详情面板 SDK 模式新增「Context 用量」标签页:类别构成条(含 auto-compact 阈值刻度)、上下文网格、记忆文件/MCP 工具/系统提示分节/子代理/技能/消息明细全字段(18 语言)。control 失败仅 `reportSwallowed`,不打扰 UI。Coverage: `sdk-manager-query.test.js`, `sdk-context-route.test.js`, `context-usage-view.test.js`, `context-i18n.test.js`, `sdk-context-usage-tab.test.js`.
- feat(web): **新建工作区目录树「启动」一步直启** — 不再先入历史列表等用户再点一次,选中即调 `/api/workspaces/launch`(服务端本已 `registerWorkspace`,历史列表照常刷新);目录树条目按 path 复用列表行的 `logCount>0 → -c` 启发式,未在列表的视为新工作区不带 `-c`。
- fix(sdk): **三处健壮性/文案修正** — ① `_runWaterfallHook` 的 plan/ask/perm 三处静默 `catch {}` 改 `reportSwallowed`;② `_messageQueue` 加 `MAX_QUEUE_ITEMS=50` 上限,超限只发 `queue-rejected{reason:'full'}`(前端 `queueFull` toast 从死监听接通);③ README `ccv -SDK` 笔误改 `ccv --sdk`,"no terminal panel" 改为承认 Header 的 scratch 多 tab 终端存在。Coverage: `sdk-manager-query.test.js`.
- fix(web): **新建工作区弹窗底部出血加高** — 嵌入 antd Modal 的 `.modalBody` 底部 padding 0 → 20px,目录树底部不再贴弹窗下边缘。

- fix(server): **新建工作区（claude 已启动、尚未发出首个请求）点击其标签不再误报「切换超时」并串流绑定项目对话** — `/events` 的 `?instance=` 无会话目录时钉死空冷源（legacy 与 v3 两处回退一律钉空串，死活实例都不再回退到绑定项目当前会话）：存活 → 空视图（`load_start{total:0,empty:true}`）+ 保持 per-project live feed，首个请求落盘即实时上屏；已死 → 维持 sid-not-found → 前端 detach 回绑定项目。`empty:true` 让客户端失效该 scope 的视图缓存快照（修复"增量恢复已删会话"残留）。前端 `sid-not-found` 按 `reason` 显示新键 `ui.resume.noSession`（18 语言）取代误导性的「切换超时」。Coverage: `events-instance-live-empty.test.js`, `sid-not-found-live-empty.test.js`.
- feat(server): **SDK 模式接通后台任务消息广播** — `_processMessage` 新增 `task_started/task_progress/task_notification/task_updated` 四类 system subtype 分支，无损透传（snake→camel）为 terminal WS 的 `{type:'sdk-task', ...}` 帧；`task_updated.patch` 保持 merge 增量语义、`skip_transcript` 原样转发、纯转发不触碰回合结算。所接 4 类为 SDK 公开契约，@internal 的 `task_summary`/`post_turn_summary` 已知暂弃（待真机观察）；无 server 端任务表 → 不做 WS 重连回放（易失 vs 建表留 UI 阶段定）。本轮仅 server 打通通道，UI 落点待真机观察后定。Coverage: `sdk-manager-query.test.js`.
- fix(server): **SDK 模式审批超时后弹窗自动关闭** — 超时统一广播 dismiss（ask→`sdk-ask-timeout`、plan→`sdk-plan-resolved{reason:'timeout'}`、perm→`perm-hook-timeout`），并接通 canUseTool 的 `options.signal`。Coverage: `branch-lib-sdk-manager.test.js`.
- fix(server): **SDK 模式改为常驻 streaming-input 进程** — 一次构造长驻 query、回合边界推一条消息；Stop 从杀进程升级为真 `interrupt()`，死亡后下一条消息以 `options.resume` 惰性重建。Coverage: `sdk-manager-query.test.js`, `sdk-manager-extra.test.js`, `branch-lib-sdk-manager.test.js`.
- fix(server): **SDK 模式支持会话中途切换（历史会话 resume）** — `POST /api/resume-session` 新增 SDK 分支，经 `switchToSession` 切换身份、下一条消息惰性重建；回合在途 409 busy。Coverage: `resume-route.test.js`.

- fix(multi-project): **删到只剩一个项目时「当前项目」不再停留在被删项目上** — 关绑定项目且有幸存者时服务端重绑到幸存者并广播 `workspace_started(rebound:true, reboundFrom)`；同名（跨目录）存活时降级为 dir-only（只搬 `CCV_PROJECT_DIR`）且不广播，同 cwd 存活则跳过。客户端按 `reboundFrom` 判定自身视图是否受影响，只有受影响域才重置并重连（`utils/reboundScope.js`）——看第三个项目的 tab 不再被强拆视图。（反转 Header 交互边界重构确立的「关绑定项目不动视图」契约。）Coverage: `live-processes-close.test.js`, `live-processes-refresh.test.js`, `resume-sessions-map.test.js`, `rebound-scope.test.js`.
- fix(web): **移除对话侧栏残留的虚线分隔符和"返回当前会话"chip** — chip 与 Header 项目 tab 点击 detach 重复；虚线在 chip 不渲染时成为孤立元素。
- fix(web): **星标快捷菜单顺序调整** — 「历史会话」行移到「Plan 自动审批」之后（新顺序：权限自动审批 → Plan 自动审批 → 历史会话 → AgentTeam）。
- feat(web): **新建工作区弹窗加「什么是工作区」帮助入口** — 副标题末尾 `(?)` 图标点击弹出说明窗（Markdown 渲染），覆盖工作区定义、按文件夹工作的安全/上下文收益、Git 项目建议（非必选）及日志清理提示；图标样式抽进 `sharedChrome.module.css`（`.helpIconBtn`）供复用。
- feat(web): **新建工作区弹窗毛玻璃背景** — antd Modal 与 Electron 浮层卡片统一 `var(--bg-glass)` + `backdrop-filter: blur(20px) saturate(180%)`，遮罩从 `rgba(0,0,0,.45)` 降到 `.18` 让 blur 透出后方内容；标题栏 transparent，阴影改浅+1px inset 高光。

- perf(server): 新建工作区弹窗打开提速 ~10x(总延迟 3.3s → 0.2s,事件循环最长卡顿 116ms → <4ms)。
- feat(web): 新建工作区弹窗默认只显示最近 5 个项目,末尾「查看更多」行点击展开。
- fix(web): 新建工作区弹窗内容区灰底去除,表格与弹窗底色一致。

- fix(web): **Git 变更面板刷新后保持开关状态** — 与文件浏览器同套 localStorage 持久化(`ccv_gitChangesOpen`,桌面 + iPad pad 模式默认关);互斥关闭(点文件浏览器/搜索图标)也落盘;constructor 读回时两面板互斥恢复(git 仅在 fileExplorer 恢复结果为关时才开),消除「上次以跳文件被动关 git 收尾」导致的刷新后双开。Coverage: `git-changes-open-persist.test.js`.

- feat(web): **[多项目] 项目标签支持拖拽排序并持久化** — 引入 `@dnd-kit` 实现 tab 条拖拽换序，顺序写 localStorage（`ccv.projectTabOrder.v1`）跨 5s 轮询与刷新保持；新 tab 自动追加末尾、消失 tab 自动剪枝；`restrictToHorizontalAxis + restrictToParentElement` 约束拖拽不飞出 strip；拖拽期间点击仍走 PointerSensor 4px 阈值不误判，tab × 关闭按钮 `onPointerDown stopPropagation` 防误触拖拽。Coverage: `project-tab-order.test.js`.
- fix(web): **切换 tab 不再闪全屏遮罩** — 删除 resume/project 切换期间的 `resumeSwitchMask` / `mobileResumeSwitchMask` 半透明遮罩，切换反馈改由 tab 条左缘全局 spinner + 切中 tab 的状态点替换环承担（`resumeSwitch` state 仍驱动，清理逻辑不变）。
- fix(web): **项目 tab 选中文字撑开高度 + 聚焦环被全局 reset 吃掉** — `.projectTab` 补 `line-height:1` / `user-select:none` / `box-sizing:border-box`；删除全局 `*:focus { outline:none!important; box-shadow:none!important }` 与 `*:focus-visible` 同理规则（这两条会把激活 tab 的 inset box-shadow 选中环在获焦时一并抹掉，正是"激活 tab 失焦才看得见"的根因），浏览器默认 focus outline 回归；MDXEditor 工具栏显式 `outline:none` 保持单环视觉。

- feat(chat): **[对话] 用户消息默认以 Markdown 渲染** — 用户气泡文本改经 `MarkdownBlock`（marked + DOMPurify，与 assistant 同一管线），标题/列表/代码/表格/链接正常成版；气泡内 markdown 配色按深底（暗色主题蓝/亮色主题深灰）反白处理（行内 code 提亮至 `#eef3ff` 达 WCAG AA，verified 文件路径 code span 补回 hover 反白反馈），避免全局深色变量在蓝底上对比不足；图片引用仍以 React 组件内联（拆分逻辑下沉为纯函数 `segmentUserTextWithImages`）；slash 命令标签与 /compact 摘要形态不变；右对齐气泡不显示 hover「另存为」栏。多行输入的换行现渲染为真实换行（此前折叠为空格）。Coverage: `user-markdown.test.js`.

- fix(multi-project): **同名项目 bound 视图下只读面板（文件树/技能/Git/专家/搜索/文件内容）不再 400 "ambiguous project name"** — 新增模块级 view scope 单例（`utils/viewScope.js`，App 每次更新镜像写入）作为单一事实源，`withViewParams` 在调用方未传 instance 时统一兜底，所有按 cwd 解析的只读请求集中消歧，不再逐点穿 instance；同一 bound 兜底应用到仍用裸 viewedInstance 的通道——终端 WebSocket 握手与 resume-session POST（否则连错同名 twin / 409），project-stats/proxy-stats 的存在性 oracle 与 MobileGitDiff 手写 `?project=` 一并收口（stats 数据仍按名共享）；另修复请求详情按 bound 项目名拼 `v2:<project>/<sid>` 导致 viewed≠bound 时 `/api/v2-entry` 404（改用 viewed 项目名）。Mobile 无 bound 兜底为已知边界（单项目为主）。顺带删除 resume.js 的临时 `[ccv-dbg]` 调试日志。Coverage: `view-scope.test.js`, `resume-route.test.js`.

- fix(multi-project): **同名项目（跨目录）[对话] 面板切换跟随** — 新会话目录 meta.json 落归属完整 `cwd`（词法归一、不 realpath），`/events` 冷加载回退池按 viewed 实例 cwd（取自其存活 PTY record）收紧，不再从共享 basename 池抓最新有内容会话；同 cwd 协同不受影响、无 `meta.cwd` 存量会话保留（不误判 sid-not-found）、实例已死退化为原整池行为。前向有效：仅新会话带 cwd 归属。Coverage: `v2-session-select.test.js`, `events-samename-cwd.test.js`.

- feat(chat): **「历史会话」迁入四芒星快捷菜单并改为真 /resume 切换（含并行项目支持）** — 历史会话列表从 Header 两处 hover 下拉迁入星号菜单「权限自动审批」之下（`ResumeSessionsRow` 复用 `ResumeSessionsList`，QuickAutoApproveRows 新增 `middle` 槽），Header 保留纯「当前项目:X」标签；列表跟随 viewed 项目（`?project=`），Mobile 同步。点会话弹 `Modal.confirm` 二次确认，确认后做真切换：新增 `POST /api/resume-session` 经 `chat-queue.injectResumeCommand` 向目标存活 claude PTY 注入 `/resume <uuid>` 进程内就地切入（复用 `_safeToInject`/`_pollUntilSafe` 安全注入、多实例二义 409、TUI 忙 409 busy），后续消息继续该会话；放开 `interceptor.markSessionStart` 跨项目守卫（hook cwd 命中存活 ccv 项目按其钥控 `beginResumeSwitch`），并行 viewed 项目也能真切换重绑。Coverage: `chat-queue-resume.test.js`, `resume-route.test.js`, `pty-manager-gap.test.js`, `v2-resume-switch.test.js`, `interceptor-resume-crossproject.test.js`, `resume-sessions-map.test.js`, `resume-history-menu.test.js`, `resume-history-i18n.test.js`.
- fix(web): **关闭项目 tab 后立即刷新 live 列表** — 点 tab 的 × 关闭会话后此前只等 5s 轮询才更新，剩一个时 Header 仍停在多 tab 形态；现新增 `liveProcessRefreshToken` 贯穿 AppBase→AppHeader→HeaderProjectSwitcher（含 SCU 白名单），close 成功后自增触发一次即时 `/api/live-processes` 重取，最后一个 tab 关闭后立即回落单会话形态，轮询保留为兜底。Coverage: `live-processes-refresh.test.js`.
- feat(web): **同一 cwd 的并行 claude 实例各自成 tab、各自看独立终端与对话** — 多实例视图层实例化：会话目录 meta.json 落 `instance`（零存量迁移），live-feed 按 viewer 的 `_ccvViewInstance` 分流、`/events?instance=` 冷加载取各自最新会话；PTY 定向/attach/close/发问锚支持 instanceKey 精确命中（同 cwd 消歧，撞名返回 409 强制带 instanceKey）；前端新增 `viewedInstance` 贯穿 tab/attach/SSE/缓存键，同 cwd 双实例各自成 tab、各自看独立终端+对话。Coverage: `pty-manager-instance.test.js`, `resume-sessions-map.test.js`, `view-cache-restore.test.js`, `view-switch-sse-scope.test.js`, `v2-session-select.test.js`, `v2-live-feed-instance.test.js`, `interceptor-instance-header.test.js`.
- feat(server): **PTY Map 改按 instanceKey 键控，同一 cwd 可起多个并发进程** — 原以 cwd 为 Map key，同 cwd 再 spawn 会顶掉旧 record。现 spawn mint 独立 instanceKey 作 key、cwd 降为 record 字段，同 cwd 不再互顶。自愈重试经内部 `_respawnInto` 复用同 record；spawn 注入 `x-ccv-instance` header，writer 解析出 sid 后经 `setPtySessionIdForInstance` 按 instanceKey 精确反挂（同 cwd 双进程可区分）。launch 路由改接 `ensurePtyForCwd`：同 cwd 已有 live claude 则复用而非新建。Coverage: `pty-manager-instance.test.js`, `interceptor-instance-header.test.js`, `pty-manager.test.js`.
- fix(web): **修复发问按全局 activePtyKey 定向导致 [终端] 对、[对话] 错** — 切到并行项目 tab 后立即发问时输入进了上一个项目的 PTY，回复写进该项目会话。现发问按锚定向：发问帧携带 viewed 项目的 `{ project, sessionId }`（sessionId 由当前会话派生），服务端按 `sessionId→project→active` 路由到目标 PTY（绕开全局 activePtyKey），PTY record 新增 sessionId 索引由 writer 回调喂入。Coverage: `pty-manager-anchor.test.js`, `terminal-anchor.test.js`.
- fix(web): **修复流式中切换 viewed 项目导致对话区串扰（终端对、对话错）** — 流式进行中切到另一项目 tab 时旧项目的实时回复混进新 viewed 对话区。前端 `_resetForViewSwitch` 漏清 `_pendingEntries`/`_flushRafId` 致旧项目缓冲 entry 切后冲刷进新视图（补清）；服务端 `_feedForSessionDir` 对无 feed 的项目改"无 feed 即弃"，不再兜底错投给绑定项目的 viewer。Coverage: `stream-switch-bleed.test.js`.
- fix(web): **修复附着撞名项目时文件树/Git/技能等只读面板全部 Failed to load** — 项目搬目录后注册表残留同名旧条目会让 view-root 解析硬 400；现撞名时单个活 PTY 优先、剔除死路径残留后剩唯一则用、仍有多个真实候选才 400，同名 bound 不再无条件短路（并行同名 tab 正确看并行项目），注册时顺带剔除同名死路径条目（瞬时不可读挂载不误删）。文件树错误态展示服务端具体原因。Coverage: `view-root.test.js`, `workspace-registry.test.js`, `new-ui-i18n.test.js`.
- fix(web): **修复多项目切换后对话区/文件树/Git 等归属错乱 + 全部只读视图跟随 viewedProject** — ①对话区主因：点「绑定项目 tab」走 handleDetachView 时不清 requests/mainAgentSessions/v2Rows 且不置遮罩，并行项目的对话残留在绑定视图（冷加载为空时永久残留）——现对称 handleActivateChip 清全部对话 state + 置遮罩 + 丢未冲刷缓冲，非增量空提交分支补 entries 清零。
- fix(web): **修复多项目切换 SSE 跨项目串扰 + 新增 per-project 视图缓存实现瞬时切回** — 串扰双根因修复：`initSSE()` 顶部统一关闭旧 EventSource 并给每次连接配 `_sseGen` 代际守卫（全部 27 个 SSE listener 首行 stale 即丢，旧连接保持项目作用域继续写共享 state 的通道根除）；`stream-progress`/`streaming_status` 服务端广播改按 viewed 项目过滤（`stream-progress` payload 带源项目、前端加项目守卫），A 项目流式 typewriter/spinner 不再渲染进 B 视图。视图缓存解决慢切换：新增 `utils/viewStateCache.js` per-project 内存快照，切走前快照、切回时立即上屏（无遮罩）并经 `?project=<p>&since=<lastTs>` 增量恢复（`load_end` 增量合并放宽到视图缓存路径、服务端 `useIncremental` 守卫移除 projectMatch 条件），不再每次全量冷加载。Coverage: `view-state-cache.test.js`, `sse-connection-gen.test.js`, `view-cache-restore.test.js`, `stream-chunk-scope.test.js`, `events-incremental-project.test.js`.
- feat(web): **live 项目 ≥2 时 Header 切换为 Electron 风格等宽项目 tab 条** — 每个 live 项目（含当前项目）一个等宽 tab：点击纯视图切换、激活 tab 主色描边、当前项目 tab 保留 hover 最近会话下拉、末位 [+] 不变；仅激活 tab 显示 ×，Popconfirm 确认后经新增的 `POST /api/live-processes/close`（仅 admin）杀掉该项目主 PTY（pty-manager 新增 `killPtyFor`，保留 record 可重启复活，杀当前锚点自动重锚存活项目）；关掉正在查看的项目自动切换到存活项目，被查看项目 PTY 死亡/被他端关闭自动 detach 回绑定项目；回落 <2 个恢复「当前项目:X」原形态，单项目交互零变化。Coverage: `live-processes-close.test.js`, `resume-sessions-map.test.js`, `new-ui-i18n.test.js`.
- feat(web): **「新建工作区」目录选择弹窗改为树形浏览 + 工作区列表改表格** — 「添加工作区」弹窗由平铺列表改为树形目录（就地展开/懒加载/可点面包屑/每行启动/启动当前目录/「前往」逐级定位，保留 git 徽标，复用 `/api/browse-dir`），DirBrowser 抽为独立组件；工作区列表由卡片网格改为五列表格（项目/路径/上次使用/日志/操作，仅按钮启动）；弹窗加宽至 1080；「浏览目录」按钮改名「添加工作区」、「常规启动」统一为「启动」（删 isElectron 分支与免审启动按钮及其 i18n）。
- refactor(web): **全站 loading 统一为公共组件替换 antd Spin** — 新增 `components/common/Loading`（`<object>` 渲染 Claude sprite 帧动画 orbiting/shimmer，三档尺寸，支持 spinning 包裹模式），替换 18 个文件 28 处 `<Spin>`，并清理 AppBase 未使用的 Spin 导入。

- fix(server): **/api/v2-entry 预期内 404 不再刷 stderr** — 点开请求详情时若该会话目录已被 quota/`/clear` 清理，NOT_FOUND 不再被 `console.error` 打进终端（404 照常返回前端），只有真异常才上报。Coverage: `v2-entry-endpoint.test.js`.

- refactor(chat): **Header 交互边界重构：并行项目 chips / 当前项目 resume 下拉 / [+] 新建项目** — Header 只呈现并行项目（chips 收窄为存活主 PTY、删 resume 子 chip），点击 chip 纯视图切换（服务端新增项目视图解析层：per-project live feed + `/events?project=` 跨项目冷加载与按 viewed 项目过滤广播，纯逻辑抽到 `lib/v2/view-router.js`，不杀不重启任何进程）。resume 收窄为当前项目 hover 下拉（仅该项目最近 5 条、无分组），点会话=纯视图切换（attachedSid + `?sid=` 冷加载，删独立 scratch 子进程模型、跨项目接管、`POST /api/resume-session`、`_resumeTakeover` 锁）。删除项目改名（alias）功能，原位置改 [+] 按钮：虚线 [+] 钮独立于项目名旁，弹「新建工作区」选择器（复用 WorkspaceList/DirBrowser，与 Electron 一致）launch 新起并行项目，当前 PTY 后台存活。删除跨进程注册表、`workspaces/activate`、`sdk-manager.resumeSession`。配套修复：并行视图/附着时 pin 不写进绑定项目 pin 文件（persist 分支补门控防跨项目串写）；`?sid=` 解析失败服务端显式发 `sid-not-found`、前端 toast+自动 detach（不再静默回退到 live 会话）；并行视图/附着可经「返回当前会话」chip 退出（detach 一并清 viewedProject+attachedSid）；Electron 聊天 tab 隐藏 [+] 死控件、chips 恒空故禁轮询；`migrate_prompt` 改按被查看项目计算。并发启动修复（并入）：pty-manager 新增幂等 `attachPtyFor` 附着切换（chip 纯视图切换后终端不再钉死在最后 spawn 的项目）+ cli.js 恢复 `setWorkspaceClaudePath` 回填并令 `spawnClaude` 兜底优先 `CCV_CLAUDE_EXECUTABLE`（修受管机器 launch 新项目错解析到被 SIGKILL 的 npm 版 claude、秒死只剩裸 shell）。Coverage: `resume-sessions.test.js`, `resume-route.test.js`, `resume-sessions-map.test.js`, `scratch-pty-manager.test.js`, `pty-manager.test.js`, `api-workspaces.test.js`, `branch-routes-workspaces.test.js`, `view-router.test.js`, `new-ui-i18n.test.js`.
- feat(web): **同名项目 tab/chip 消歧为 `name [1]` / `name [2]`** — 按 cwd 字典序编号（respawn 稳定），序号用不收缩 span 防长名省略号裁切，tab hover 显示各自完整目录；修复「两个同名 tab 同时点亮」——绑定 tab 按其 instanceKey（服务端 attached PTY）单独识别。Coverage: `resume-sessions-map.test.js`.
- fix(web): **绑定项目 tab 高亮即时且正确** — viewing 改由客户端计算（`/api/live-processes` 的 `currentInstanceKey` + 纯函数 `resolveBoundInstance` 裁决），不再依赖轮询滞后的服务端 `active` 指针，修复「绑定 tab 不亮」与点击→高亮延迟，多客户端各自正确。Coverage: `resume-sessions-map.test.js`, `resume-route.test.js`.
- feat(web): **刷新后记住并行工作区视图** — 切换到的并行项目（chip/tab 点击或并行 /resume）持久化到 localStorage（`ccv_viewedWorkspace`：project + instanceKey + cwd），刷新先经 `/api/live-processes` 校验再恢复；instanceKey 失效按 cwd 重解析新实例，同名歧义一律回落绑定不按名猜测，真实用户动作（detach/bound resume/launch）统一清除记录。Coverage: `viewed-workspace-storage.test.js`.

## 1.8.x 系列总结(2026-08-24 → 2026-10-08,15 个 patch)

1.8 主线围绕 **「多项目 / 多实例」** 与 **「会话视图沉浸感」** 两条主轴演进,共 53 条变更(28 feat / 18 fix / 5 refactor / 2 perf)。

**多项目并行与同名消歧(本系列最大主题)** — 从 1.8.21 的拖拽排序收尾倒推,这条线历经:Electron 风格等宽 tab 条取代单项目标签(`project-tab-bar`)→ tab × 关闭并自动重锚 → 同一 cwd 多实例并发(PTY Map 改 instanceKey 键控)→ 同名跨目录项目全链路消歧(view-scope 单例、读路由统一消歧、对话面板按 cwd 隔离)→ 视图缓存瞬时切回 + SSE 跨项目串扰修复 → 发问按锚定向(不再串话)→ 刷新后记住并行工作区视图 → 拖拽排序持久化(本条)。

**SDK 模式对齐 PTY** — `ccv -SDK` headless 跑通完整 PTY 观测面(代理 + fetch hook + v2 存储 + SSE 流式);审批(allow/deny/allowSession)、AskUserQuestion / ExitPlanMode modal、终端 WS、slash 命令提示、压缩边界全部对齐;SDK 主会话不再被误判为 teammate 或 sub。

**对话渲染与 markdown** — 用户消息默认 markdown 渲染(行内 code 提亮至 `#eef3ff` 达 WCAG AA);markdown 链接外链新标签打开、本地文件链接走内嵌查看器;反引号包裹的真实文件路径可点击并跳转行号;「Minimal conversation」把连续工具调用合并为单气泡;floating composer 改为渐变压底;对话窗口上限桌面 800 / Android 400 / iOS 300。

**任务与协作** — Claude Code task checklist HUD 钉在 composer 上方(TaskCreated/TaskCompleted/PostToolUse 三 hook 桥接,SSE `task_update` 广播);ultraplan 新增「Test Analysis Expert」preset(Plan 工具驱动 + 双轮强制 review + Midscene YAML 生成);「历史会话」迁入星号菜单改真 /resume 切换(POST `/api/resume-session` 注入 `/resume <uuid>`)。

**文件浏览与搜索** — 远程/云容器文件浏览器弹窗(树 + Finder 网格、右键菜单、拖拽移动、上传、下载到本地);搜索 worker 线程化防大仓库冻结 + 上下匹配导航;文件类型 SVG 图标主题化;Office / PDF 暗色主题对比修复。

**System Prompt 体系** — 内置 7 套模型 preset 默认生效 + tombstone 禁用机制;`-c`/`-r` resume 钉住原始 system prompt(防 KV cache 失效);剔除 7 个 loop-volatile 动态变量;`ccv run` headless 也走完整注入管线。

**依赖与基础设施** — 共享模块抽 `@ccv/core`(12 个 isomorphic 模块、边界 gate 接入 CI);测试按包分布式重排(466 个根 test/ 拆到 6 个 package);`json-store` 统一本地配置写内核;本地凭证 AES-256-GCM vault 加密落盘;pnpm 11 迁移 + `allowBuilds` 收紧 install 脚本。

**焦点 / 遮罩 / 选中样式修复** — 删除全局 `*:focus{outline:none!important}` 与 `*:focus-visible`(它们会把激活 tab 的 box-shadow 选中环吃掉),浏览器默认 focus 环回归;删除 tab 切换的全屏 `resumeSwitchMask` 遮罩(改由 tab 圆环承担反馈);`.projectTab` 选中文字撑开高度修复。

此后进入 **1.9.x** 主线。

## 1.7.0 ~ 1.7.23 版本汇总

- fix(security): **CVE-2026-13676 (fast-uri) + CVE-2026-39244 (adm-zip) patched** — dependency fixes carried in from community PRs #140 / #141 (the tool-catalog 2.1.233 sync and the Activation-section docs shipped in the same window are listed under 1.7.22 above, where they were first recorded).

- feat(proxy): **per-role proxy sources for Main Agent / Sub-Agent / Teammate** — the hot-switch dialog gains a "Role Assignment" section (visible once the Main Agent uses a proxy profile, or Default with a custom endpoint) so Sub-Agents and Teammates can each follow the Main Agent (default), use built-in Default, or point at their own profile — e.g. an expensive model for the Main Agent and a cheaper one for Sub-Agents. Role assignments are workspace-scoped (`active-profile.json` is now `{ activeId, roles }`, merge-written atomically and watchFile-synced to teammate processes within ~1.5s), utility requests (`count_tokens`/heartbeat) always follow the process-primary role's source (the Main Agent's in the leader process, the Teammate's own inside a teammate OS process), and the Sub-Agent role only applies to `cc_is_subagent=true` requests (Claude Code ≥ 2.1.181) so compaction/title calls never get rerouted. Teammates are recognized in BOTH forms: separate OS processes (`--agent-name` argv) and in-process native agent teams (the "running as an agent in a team" system-prompt marker — without this, 2.1.x in-process teammates silently kept the Main Agent's source). With Main Agent on Default + the official api.anthropic.com endpoint the section hides and stored assignments stay dormant (they revive untouched when a proxy is reselected). Requests rewritten through the fetch hook now stamp `proxyRole` into the v2 journal (`proxy.role`) for future per-role stats. ccv proxy mode (`ccv run` / `ccv` CLI / Electron tabs) routes per role too — the proxy classifies the buffered body, picks the role's upstream, and the retry engine + stats use the role's profile.
- feat(system-prompt): **auto header entry + model-aware default tab for Edit System Prompt** — the entry (now a chip icon, replacing the pencil) auto-appears in the header toolbar (Web) and the native tab bar (Electron) whenever a custom prompt is configured to inject at the next launch — a model entry matching the currently resolved model (workspace or global scope), or the workspace Default sentinels — with no manual pinning needed, and disappears again when nothing is in effect (manual pins are unaffected; `CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` suppresses it). Opening the modal now preselects the tab of the entry matching the active model (e.g. `k3` → `KIMI-K3`), falling back to the Default tab when nothing matches. Backed by a new lightweight `GET /api/expert/system-prompt-status` endpoint and a `matched`/`modelId` pair added to `GET /api/expert/model-prompts`, both computed server-side with the same resolver + matcher used at spawn (including the bare-`k3` → Kimi alias).
- feat(tools): **All-tools catalog synced to Claude Code 2.1.233** — adds 21 tools (TodoWrite returns, plus REPL, SendFeedback, Projects, ProposeGoal, ReadNotifications, ListAgents, SendFile, SendUserFile, SendUserMessage, EndConversation, the MCP resource trio ReadMcpResource/ReadMcpResourceDir/ListMcpResources, and the registry-discovery seven SearchMcpRegistry/SuggestConnectors/ListConnectors/SuggestPluginInstall/SuggestSkills/ListPlugins/ListSkills), drops 4 tools removed upstream (TeamCreate/TeamDelete/getDiagnostics/executeCode — ToolSearch kept pending confirmation), and introduces the "MCP & Extensions" category (`ui.toolCatalog.cat.mcp` × 18 locales): 57 tools with concept docs in all 18 languages (English masters grounded in the 2.1.233 sdk-tools.d.ts schemas and binary tool descriptions).
- docs(concepts): **"Activation" sections for gated tools (×18 locales)** — 31 tool concept docs gain a translated Activation section between When to Use and Parameters documenting enablement: env vars (`CLAUDE_CODE_REPL`, `CLAUDE_CODE_ENABLE_TODO_TOOLS`, `CLAUDE_CODE_DISABLE_ARTIFACT`, …), provider availability (Bedrock / Claude Platform on AWS / Google Cloud / Microsoft Foundry), plan tiers, and generic "server-side feature flag" notes (no internal flag names); availability bullets previously buried in Notes (ListAgents, SendFile, SendUserFile, SendUserMessage, SearchMcpRegistry, SuggestConnectors, ListConnectors, SuggestPluginInstall, SuggestSkills, ListPlugins) moved into the new section; new apps/web/test/tool-activation-concepts.test.js pins the section, 18 translated headings, and the 31-tool scope.
- fix(updater): **pnpm-global installs no longer self-update via `npm install -g`** — `detectPnpmGlobalInstall` mirrors the Homebrew detector on the pnpm virtual-store marker (`/.pnpm/cc-viewer@<version>/` in the module realpath, reliable for any PNPM_HOME / custom global-dir), so `pnpm add -g cc-viewer` users get a `pnpm_managed` state instead of a detached npm install that would leave a second copy at the npm global prefix (dual-channel pollution); the banner route (`update_major_available`) and a new `update.pnpmManaged` server-i18n key (×18 locales) hint `pnpm add -g cc-viewer@<version>`. Brew detection and genuine-npm behavior unchanged; new test/updater-pnpm.test.js (26 tests, fast tier, zero network).

- ui(system-prompt): **type-ahead model names in "+ Add model"** — the name field is now an AutoComplete fed by locally configured models: every hot-reload proxy profile's model mappings (incl. the default profile) plus settings.json's `model` / `env.ANTHROPIC_MODEL`, with `[1m]` suffixes stripped. Names already added in the selected scope are hidden, arbitrary free-form names still work, and Enter no longer submits the dialog or silently picks the first suggestion. Both fetches are non-fatal (`reportSwallowed`, empty list on failure).

- fix(release): **align npm package metadata with the release tag** — bump `package.json` and `package-lock.json` to 1.7.20 after the v1.7.19 workflow attempted to republish the already-existing 1.7.18 package. This repair release republishes the CodeFuse managed-lifecycle fix to npm and unblocks the downstream Homebrew update.

- fix(codefuse): **managed `--ccv` sessions now terminate with Claude** — CCV recognizes CodeFuse's isolated `CLAUDE_CONFIG_DIR`, subscribes before spawning the PTY so immediate exits cannot be missed, tears down the viewer on the final (post-retry) Claude exit, and passes through its exit code. Standalone CCV retains its reconnect-friendly persistent lifecycle; signal cleanup unregisters the managed listener before killing the PTY to avoid a false second-interrupt exit 130.
- ui(chat): **PC composer polish** — the composer card is capped at 1000px and centered on wide screens (shrinks responsively below); the card sits on its own input strip (`--bg-input-strip`, light gray `#F9F9F9` in the light theme) as a pure-white surface with a soft 8px drop shadow; and focusing the desktop textarea animates it to two lines (`height 0.2s ease`), collapsing back to content height (min one line) on blur. Autosize moved to a shared content-box helper (`resizeChatTextarea`) so an empty input snaps to exactly one line; mobile metrics/behavior unchanged.
- fix(system-prompt): **bare `k3` resolves to the Kimi entry** — third-party proxies normalize `k3[1m]` → bare `k3` at spawn, which never matched `KIMI` / `KIMI-K3` entries (the match is `id.includes(entryName)`, and `"k3"` contains neither). `matchModelPrompt` now expands a small alias table (`k3` → `k3` / `kimi-k3` / `kimi`) before substring matching, so the Kimi preset actually injects for kimi-profile sessions; non-alias ids are untouched.

- feat(v2): **persist agent identity from the wire header** — new `server/lib/v2/agent-id.js` parses `x-claude-code-agent-id` (`name@session-…` named / pure-hex anonymous) and the writer stores it as an optional `agent` field on journal req lines. Teammate display names no longer depend on the frontend's window-scoped heuristic registry, so names survive cold loads and mid-session gaps (new captures only).
- fix(chat): **chat classification reuses the server-side typeTag** — wire-v3 assembled entries carry their source row (`_v3Row`); `classifyRequest` returns `row.typeTag` verbatim instead of re-deriving from a body stripped of system/tools, so [对话] and the request list agree on Teammate vs SubAgent (and keep the server's role subTypes like `SubAgent:Bash`). Teammate rows surface the persisted agent name; main-agent detection prefers the kind-derived `mainAgent` flag.
- fix(chat): **subagents are no longer mis-tagged as Teammate** — since Claude Code 2.1.199 plain subagents are also granted the SendMessage tool, which broke `isNativeTeammate`'s tool-based discriminator (anonymous Explore subagents rendered as "Teammate: X"). `isTeammate` now consults two hard signals first: the persisted `x-claude-code-agent-id` shape (`name@…` named → Teammate, pure-hex → SubAgent) and the CLI-reported `cc_is_subagent=true` billing marker (→ SubAgent), which the server's full-body classification applies too.
- fix(v2-read): **crash orphans finalize as completed deltas on cold reads** — a dead session's req-without-done now emits as a completed delta (`response:{body:null}`) instead of an inProgress placeholder, so the client reconstructor accumulates its message slice; previously the slice was skipped, every later entry failed its `_totalMessageCount` check and the batch slimmer's last-carrier merge blanked the whole chat. Live sessions keep the placeholder (liveness gate: owner pid + journal mtime).
- fix(chat): **degraded merge for broken carriers** — a `_reconstructBroken` entry that is its session's only carrier merges as a truthful prefix (create branches only, `_seqEpoch` three-part guard); the session is stamped `_partialData` and ChatView shows an "incomplete session" banner. Same-session merges onto a partial base whole-replace instead of prefix-extending (no tail duplication); anchor-hit merges clear the flag. Parity/reorder test pipelines kept in sync.

- feat(chat): **render tool_result images from Claude Code 2.x session logs** — new `server/lib/v2-transcript-normalizer.js` (CLIENT-SAFE) converts the new top-level-`message` JSONL format into legacy entries (per-session grouping, `/clear` segmentation, `message.id` assistant-row merging, `uuid` dedup), wired into cold/local/live ingest. The existing `extractToolResultImages` → `ToolResultView` chain then renders base64 images unchanged.
- ui(chat): **tool-result images open the full-screen ImageLightbox** — click-to-zoom (ChatImage pattern), `cursor: zoom-in`.
- ui(chat): **simplified mode inlines tool-result images** — with "show full tool content" off, tool results with images render them directly under the tool pill (memoized, `loading="lazy"`); the hover preview keeps the truncated text only. New `shouldInlineToolImages` / `formatOversizedImagePlaceholder` predicates unify the oversized placeholder across ToolResultView and the pill.
- fix(chat): synthetic entries no longer render "undefined" status/method; per-message timestamps survive `applyBatchEntryTimestamps` so v2 bubbles keep real times and the "view request" jump works.

- prompt(kimi): **anti-loop guardrails in the Kimi system-prompt presets** — `kimi-k3` and `kimi-k2.7-code` gain self-regulation rules: one wide read over many small reads, a hard "same file twice → never a third time" repetition check that names the offset/limit re-read pattern, a convergence budget (partial report beats endless exploration), and a forced self-assessment line every ten tool calls. Real-trace evidence: a K3 reviewer subagent read `src/App.jsx` 251 times oscillating `limit 40↔50` at the same offset, emitting zero text across 342 turns.

- perf(log-list): **session list row cache** — `GET /api/local-logs` re-scanned every session on every call (full journal fold + recursive dir walk + 256KB prompts head read per session, all sync). With 100+ sessions this blocked the event loop for seconds. New `server/lib/v2/session-list.js` caches per-session rows keyed by journal+prompts size+mtime; repeat calls drop to O(N statSync + 1 readdir) ≈ 1-3ms. All existing gates (wireFormat, sentinel, discard, error→keep) preserved verbatim. Cross-review hardening (2026-07-31): freshness key spans prompts.jsonl (written after the journal line / backfilled on crash-resume), O(N²) prune → Set, delivered rows re-copy nested preview/leader so callers can't poison the cache.
- perf(log-list): **migrationStatus 10s TTL memo** — `migrationStatus` was called on every SSE connect, every list refresh, and every workspace boot, each time stat-scanning all v1 files of all projects. A per-(logDir, project) 10s TTL memo collapses repeat calls to a Map lookup; the convert manager invalidates on worker completion so a finished conversion is reflected immediately.
- test(log-list): **TTL memo + invalidation hook behavior coverage** — injectable clock drives the 10s window (serve within TTL / recompute after expiry / per-project `_invalidate`); the convert-manager test pre-fills a stale memo verdict and asserts the worker's `final` message drops it so the next call re-scans. Removed a tautological key-collision test; the stale/recompute contract is pinned observably instead (meta change invisible to the cache until the next journal append; prompts append alone triggers recompute).
- feat(log-list): **server-side pagination for the log modal** — `GET /api/local-logs?page=&pageSize=` returns `{items, total, page, pageSize}` for the current project, summarizing only the requested page's sessions (rest ride the row cache). New `listV2LogsPage` (log-management) + `summarizeSessionPage` (session-list); the modal's v2 table is now a controlled server-paginated grid (50/page) instead of one unpaged fetch. Selection (`selectedLogs`) is unchanged — a cross-page Set feeding the existing per-file delete whitelist. No params = legacy grouped shape (backward compatible); v1 view untouched.
- feat(log-list): **project switcher in the log modal** — the modal toolbar gains a project dropdown to view other projects' v2 session logs without switching the active workspace. `GET /api/local-logs?page=&project=` serves any project (strict `sanitizePathComponent` compare rejects `..`/separators → 400); the response carries `_allProjects` for the dropdown. Frontend keeps two project concepts separate: `currentProject` (active, drives migration counts/banner) vs new `logViewProject` (viewed); viewing a non-active project disables the v1-migration button + hides the unmigrated banner, and switching clears the selection. Alias-aware labels (`alias (dir)`). Desktop only.
- ui(log-list): **fixed-height modal content + pinned pager** — the v2 table's content box is a fixed height (desktop `min(600px, 100vh-280px)`) so swapping the table for a spinner no longer bounces the modal; antd `scroll.y` keeps the header sticky and pins the pager to the box bottom; `hideOnSinglePage` hides the pager when only one page exists.

- ui(avatar): **refresh the Kimi model logo** — new mark with the brand-blue dot kept fixed (`#1783FF`) and the "K" glyph switched to `currentColor` so it follows `--model-logo-mono` (white in dark mode, black in light mode), matching the GLM/MiniMax mono-logo theming.

- feat(context): **Kimi models no longer forced into the 200K bucket** — `MODEL_CONTEXT_SIZES` gains a `/kimi|moonshot|^k3$/i → 256K` entry (Kimi's real window), so the server-computed `context_window_size` reflects the correct 256K scale; for the user-visible bar, `classifyContextWindow` buckets kimi/moonshot-prefixed models **and bare `k3`** into 1M (avoids a mid-session 200K→1M rescale; the bar simply under-reads against the true 256K ceiling). Bare `k3` must be 1M because hot-switching to `k3[1m]` makes the upstream strip the suffix and return `response.body.model: "k3"` — the response-first resolver would otherwise split the bar's denominator (200K) from the request side (1M). The `[Nk]/[Nm]` suffix still overrides everything.

- fix(context): **context bar window follows the hot-switched upstream model** — the SSE `context_window` producers (`log-watcher` live path and `/events` cold-load) sized the window from the request model (`body.model`), which under proxy hot-switch is the original client model, not the real upstream one. `getContextSizeForModel` now accepts a log entry and prefers `response.body.model` (same precedence as the frontend's `getEffectiveModel`), skipping the stale startup cache on that path; `adaptContextWindow` gains a 256K→1M correction tier so an over-window kimi reading no longer pins the bar at 100%.

- fix(context): **explicit `[Nk]/[Nm]` config suffix wins over upstream model normalization** — hot-switching to `k3[1m]` makes Moonshot return `response.body.model: "k3"` (the `[1m]` context marker is client-side and not echoed back); the response-first resolver then misread the window as 200K (bar showed 76% instead of 15%). New `getCalibrationModel` (context-rules.js, shared src/server) resolves the calibration model with the request-side explicit suffix taking precedence over the upstream-normalized response, falling back to response-first otherwise; both `resolveCalibrationTokens` (frontend) and `getContextSizeForModel` (server SSE) now use it, so the bar's denominator honors the configured 1M intent.

- ui(proxy-stats): **retry stats chart colors aligned with the app's theme tokens** — `BarChart`'s grouped-series colors no longer reuse `--color-success`/`--color-warning` (misreadable as "good/bad" on the upstream-vs-downstream availability bars); added a dedicated `--color-chart-series-2` identity color, validated against `--color-primary` for CVD separation and lightness band in both themes. `statusColor()` and two inline `Tag` colors switched from antd's preset palette names (`'green'`/`'orange'`/`'red'`) to antd's semantic status names (`'success'`/`'warning'`/`'error'`), matching the convention already used by `DetailPanel`'s HTTP status Tag.

- fix(test): **stop viewer resources before removing CLI-test temp directories** — `server-ports-busy` and `branch-server` now tear down `server.js` timers/watchers before deleting their isolated `CCV_LOG_DIR`; shared best-effort cleanup uses `fs.promises.rm` with native retries for transient `EBUSY`/`ENOTEMPTY`/`EPERM` failures.

- fix(migrate): **迁移完成后仍反复提示迁移** — `pendingOf()` 仅按文件大小比对判断是否需要迁移，忽略了 `wire-v2-convert-state.json` 中的 `status: 'done'` 标记。迁移完成后活跃的 v1 日志继续增长（双写），大小不匹配导致误判为待迁移。修复：`pendingOf()` 检测到 `status === 'done'` 时直接返回无需迁移。

- fix(ccswitch-import): **running cc-switch → `database is locked`** — importing from cc-switch *while it is open* failed with `导入失败（未检测到 cc-switch 或读取出错）: query failed: database is locked` because the read-only connection's first query contends with cc-switch's `BEGIN EXCLUSIVE` write lock (its real contention mode: a valid hot journal under an EXCLUSIVE transaction blocks even read-only readers, unlike `BEGIN IMMEDIATE`). The prior malformed-journal fix only caught `SQLITE_BUSY` on its own escalation path; on the main read path `BUSY` escaped to the catch-all and surfaced as the opaque `query failed: database is locked`. Fix in `server/lib/ccswitch-import.js`: detect `SQLITE_BUSY` on **every** path (the read-only open and the providers query), retry once after a 200ms backoff (cc-switch's write transactions are short — transient locks usually clear), and if still held surface the friendly `cc-switch db is locked (cc-switch may be running); retry shortly` instead of the raw wrapper. New `test/ccswitch-import.test.js` cases use a child process holding `BEGIN EXCLUSIVE` to deterministically reproduce both the held-lock (→ friendly message) and transient-lock (→ retry recovers providers) paths.

- fix(ccswitch-import): **malformed leftover journal → `attempt to write a readonly database`** — importing from cc-switch failed with `导入失败（未检测到 cc-switch 或读取出错）: query failed: attempt to write a readonly database` when cc-switch had been killed mid-write and left a **malformed** `cc-switch.db-journal` (truncated/corrupt rollback journal) behind. SQLite must discard a malformed journal to open the DB, which is a write; the read-only connection (`readOnly:true`) refused it → `SQLITE_READONLY`. Root cause locked deterministically: a malformed journal trips recovery; the trigger is a torn/partial journal from an unclean crash. Fix in `server/lib/ccswitch-import.js`: keep the default read-only open, but on `SQLITE_READONLY` escalate **once** to a read-write open guarded by `PRAGMA query_only = ON` (lets SQLite recover/discard the corrupt journal, blocks our own writes), then retry — mirroring what cc-switch itself does on its next normal launch. `SQLITE_BUSY` on the escalation path surfaces a clear "db is locked; retry shortly" message; all other errors still surface their real cause (`query failed: …`, e.g. "file is not a database"). New `test/ccswitch-import.test.js` cases plant a garbage `-journal` next to a valid DB and assert recovery reads providers + cleans the journal, with a follow-up plain read-only read proving the DB is left clean.

- fix(test): `windows-npm-root-regression` 的「cc-viewer 自身目录是最后兜底候选」断言改为与 `resolve(repoRoot, '..')` 比对，不再要求路径以 `node_modules` 结尾——该后缀只在 `npm i -g` 布局下成立，git clone 检出（CI）下父目录是 workspace 目录，导致 CI 失败。

- fix(electron): **add missing `src/utils/` to electron-builder bundle** — `server/lib/v2/meta-rows.js` and `server/lib/v2/live-feed.js` import `classifyRequest` from `src/utils/requestType.js`, but `electron-builder.yml` did not include `src/utils/**/*` in its files list. The packaged Electron app crashed at startup with "Cannot find module '.../src/utils/requestType.js'". Added `src/utils/**/*` to the electron-builder files array (npm packaging was already correct via `package.json` files).

- fix(findcc): **reorder Claude discovery priority — native binary beats PATH on Windows** — `resolvePreferredClaudeSelection` now checks `resolveNativePath()` before PATH-based and npm-based resolution. On Windows, PATH may surface a postinstall stub (no-extension shim / `.cmd` / `.ps1`) that causes `ERROR_BAD_EXE_FORMAT` (193 / 216) when spawned directly; the platform binary bypasses that. Added 6 unit tests covering the full priority chain (configured → codefuse → native → path → npm) including a Windows-specific regression test for the ERROR_BAD_EXE_FORMAT scenario.
  - Priority order: configured → codefuse → **native** → path → npm (native moved from last to third)

- ui(proxy-stats): **retry stats UI redesign — Config|Stats merged into one tabbed modal** — the hamburger `retry-config` entry now opens a `ProxyStatsModal` with a `Segmented` switch (Config default); desktop and mobile no longer take separate paths. The Stats tab is a sectioned `ProxyStatsDashboard` charted by a new zero-dependency SVG `BarChart` (upstream-vs-downstream availability, retry histogram, retry-burden buckets).

- feat(proxy-stats): `aggregateRecords` gains a global `retryBurden` 5-bucket distribution (0 / 1-5 / 6-20 / 21-50 / >50) plus per-bucket `retryCodeCounts` / `dominantFailStatus` / `dominantFailCount` on byModel/byPath/byProfile, surfaced as a "Dominant Fail Code" column in each dimension table.

- ui(proxy-stats): Config tab uses a two-column `Strategy` / `Execution Parameters` grouped layout, falling back to one column on narrow viewports.

- fix(win): **Windows 上 `ccv` 误报「找不到 Claude Code cli.js」** (#137) —— `getGlobalNodeModulesDir()` 用 `execFileSync('npm.cmd', …)` 取全局 `node_modules` 根目录，而 Node 修复 CVE-2024-27980 后（18.20.2/20.12.2/22.0.0）不带 shell 直接 spawn `.cmd`/`.bat` 会同步抛 EINVAL，异常被 catch 成 `null`，导致所有依赖全局根目录的 Claude 探测全部落空——即使包就装在报错信息打印的那个目录下。改走 `cmd.exe /d /s /c npm root -g`（argv 为固定字面量，无插值），新增 `inferGlobalNodeModulesDir()` 免 npm 兜底（`NPM_CONFIG_PREFIX` / `%APPDATA%\npm` / Program Files / nvm-windows / Volta / cc-viewer 自身所在目录），超时 2s→10s，并容忍 npm 告警前缀（取最后一行非空）。
- fix(electron/win): **打包版 Electron 开 tab 报 `spawn node ENOENT`、tab 永久卡加载中** (#129) —— tab worker 的 `fork()` 以 `where node` 结果作 `execPath`，失败时回落到裸字符串 `'node'`，而打包版 GUI 进程不继承 shell PATH，该回落无法解析。现回落到 Electron 自带二进制 + `ELECTRON_RUN_AS_NODE=1`（无需外部 Node；node-pty 预编译产物为 N-API，跨 ABI 稳定），`where` 多行输出只取 `.exe`，用真实 Node 时清除该变量；`child.on('error')` 立即 `clearTimeout` + 置 error 态并广播（不再干等 30s ready-timeout），`child.send()` 加 try/catch 经 `appendDiag` 记录，避免 `write EPIPE` 盖掉真实原因。

- ui(proxy): **fuse retry config and stats into a unified split-page** — `RetryConfigForm` extracted from RetryConfigModal as inline component; `UnifiedProxyRetryPage` with left config / right stats panels (independent scroll); recent records table filtered to errors only. Shared `isProxyMode()` utility eliminates duplicated proxy-detection logic. Proxy stats toolbar/sidebar buttons removed; unified page now reachable via hamburger menu. P1–P2 code-review fixes applied.

- ui(chat): **`[UltraPlan]` tag above UltraPlan user bubbles** — when a chat user message was submitted via UltraPlan (`UltraPlanModal`/`buildLocalUltraplan`) or CLI `/ultraplan`, a small blue tag now appears above the user bubble so these special inputs stand out. Detection lives in the user-input classifier: new `isUltraplanText()` in `src/utils/contentFilter.js` matches the `<system-reminder>[SCOPED INSTRUCTION]…` marker (emitted only by `ultraplanTemplates.js`) on the **raw** text before `stripSystemTags` removes it — anchored inside a single reminder block (negative-lookahead on the close tag) to avoid tagging prose that merely mentions the phrase after an unrelated reminder. `classifyUserContent()` now returns a message-level `ultraplan` flag (additive key); `ChatView` threads it through both the array and string user-render branches (never on `plan-prompt`), and `ChatMessage.renderUserMessage()` renders the tag via new `.ultraplanTag`/`.ultraplanTagRow` classes (blue = `var(--color-primary)`, no `!important`). Reuses the existing `ui.ultraplan` label. New `test/ultraplan-detection.test.js` covers the detector (codeExpert/researchExpert/custom/seedPlan-prefixed + prose-mention / after-closed-reminder negatives) and the `classifyUserContent` flag (incl. non-first block via `.some`).
- ui(menu): **distinct icons for the log/prompt/messaging entries** — the hamburger「日志管理工具」now uses a notepad (`FileTextOutlined`) and「查看用户 Prompt」a single speech bubble (`MessageOutlined`), replacing the near-identical import/export box-arrow glyphs. The「通讯软件接入」entry and the MessagingModal title use a new two-bubble dialogue icon (`src/components/common/DialogueIcon.jsx`, lucide *messages-square*, `.anticon`-wrapped `currentColor` stroke) so the two-party IM integration reads differently from the single-bubble prompt entry.

- ui(retry-config): **hide the「代理重试配置」menu entry unless proxy mode is confirmed** — the hamburger entry (and its pinned shortcut / Electron tab-bar pin, which all derive from the same menu descriptors) now only renders when a non-built-in proxy profile is active, or the built-in Default points at a non-official endpoint (reuses ProxyModal's `api.anthropic.com` origin test). On an official subscription — or before `/api/proxy-profiles` has loaded — the entry is hidden, since retry orchestration only targets proxy gateways.

### Fix: `which claude` still shows the ccv wrapper after `ccv --uninstall` + `npm uninstall -g cc-viewer` (stale shell function → `command not found: ccv`)

- **Root cause:** the rc-file cleanup in `removeShellHook()` works — the marker block IS removed from disk — but every already-open shell keeps the `claude()` wrapper function loaded in memory (a child process cannot `unset -f` in the parent shell). Once `npm uninstall -g cc-viewer` deletes the `ccv` bin, the stale function's tail `ccv run -- claude --ccv-internal "$@"` hard-fails with `command not found: ccv`. The existing `unset -f claude` hint printed by `--uninstall` was one dim line immediately buried by the louder "done" message.
- **Fix — self-unsetting guard in both hook variants:** the generated `claude()` function now opens with `command -v ccv >/dev/null 2>&1 || { unset -f claude; command claude "$@"; return; }` — a stranded wrapper transparently degrades to the real `claude` AND removes itself from the live shell on first use, so `which claude` is clean from then on. Placed after the `--ccv-internal` strip branch; identical in native and npm variants (the npm variant's terminal action is `command claude` anyway, so early-return just skips self-heal). Existing installs pick the guard up on their next `ccv -logger` via the content-differs reinstall path. The guard runs `hash -r` first so a stale command-hash entry in a long-lived shell cannot false-pass the `command -v` check on the first call after the binary is deleted (review finding — the false-pass would have reproduced the exact reported symptom once before self-correcting).
- **Fix — uninstall tombstone stops self-heal resurrection:** the npm-mode hook backgrounds `ccv -logger` when it detects a missing injection, which could silently re-install everything in the window between `ccv --uninstall` and `npm uninstall -g`. `--uninstall` now writes `<claude-config-dir>/cc-viewer/uninstalled.flag` (config-dir anchor — LOG_DIR honors `--log-dir`/`CCV_LOG_DIR` overrides and would desync); hook self-heal calls now pass `--self-heal`, which the `-logger` handler vetoes silently (before mode detection, so a backgrounded heal with claude fully uninstalled exits 0 with no error noise). Plain `ccv -logger` within a 10-minute grace period refuses with a `--force` hint (closes the race for already-deployed hooks that still call plain `-logger`); an aged tombstone or `--force` clears the flag and installs — re-enabling stays one command. Residual risk documented: old deployed hooks after the grace period could still reinstall until their hook text is rewritten.
- **Fix — `removeShellHook()` false success:** it reported `removed` whenever the START marker was present, even when the block regex didn't match (user-damaged END marker) and the rewrite changed nothing; per-file outcomes also collapsed into a single `lastResult`. It now returns per-file results (`removed`/`corrupt`/`error`), leaves corrupted files untouched with an explicit warning (new `cli.uninstall.corruptBlock` key), and `--uninstall` prints one line per cleaned rc file; `cli.uninstall.hookFail` now carries the failing `{file}`.
- **Clearer uninstall guidance:** `cli.uninstall.reloadShell` now says to run `unset -f claude` in each terminal where claude will be used — or just open a new terminal (`exec $SHELL`); `cli.uninstall.done` makes the ordering explicit (`npm uninstall -g cc-viewer` comes AFTER `ccv --uninstall`). New/updated keys (`reloadShell`, `done`, `corruptBlock`, `hookFail`, `cli.logger.justUninstalled`) in all 18 locales. Known npm-mode hazard (unchanged, CLI guidance covers the ordering): removing the package before `ccv --uninstall` leaves a dangling static import in claude's cli.js that only `ccv --uninstall` can remove.
- Coverage: CI-safe source invariants pin the guard in BOTH hook variants and `--self-heal` on both self-heal calls (`test/cli.test.js` template-invariants suite); behavioral cases for corrupted-block no-rewrite/no-false-success, per-file reporting across multiple rc files, tombstone write, self-heal veto, grace-period refusal + `--force`, and aged-tombstone clearing (tombstone tests pin `CLAUDE_CONFIG_DIR` to a shared tmp dir — the `NODE_TEST_CONTEXT` guard otherwise gives each spawned child a different pid-scoped config dir, making the tests vacuous). Verified end-to-end on a real zsh: stale function with `ccv` off PATH runs the real `claude --version` and self-unsets (`which claude` → binary). A second 5-perspective team review (architecture / shell+security / regression / test-audit / maintainability) found no P0/P1; its adopted P2 hardens the tombstone fall-through tests with a sanitized PATH + fake native claude under the pinned config dir, so they can never inject into a user-writable real global claude install. Backlog: atomic rc writes, CRLF residue in the hook regex, ZDOTDIR, fish shell, `--uninstall --purge` of the data dir, isTTY heuristic for legacy self-heal detection, orphan-START downgrade in `removeShellHook` (mixed valid+corrupt blocks still report `removed` and leave the corrupt remnant), stderr note when the tombstone write fails, tombstone file left behind after a full uninstall.

- feat(proxy): **LLM proxy retry engine** — borrowed from `llm-retry-proxy` (Python) and re-implemented natively in Node. The proxy now retries overloaded upstream responses (502/503/504/529/429) for LLM API requests (`/v1/messages` and friends, detected via the existing `isAnthropicApiPath`), with three configurable strategies: **serial** (sequential retry), **race** (concurrent hedged requests, first 200 wins, rest aborted), and **stagger** (interleved hedging). `off` is the default (backward-compatible — no retry). 429 honors the upstream `Retry-After` header (seconds or HTTP-date). Streaming responses only retry **before the first byte** — once a 200 stream starts flowing it is passed through untouched to avoid corrupting already-sent content. The response carries an `X-Forward-Attempts` header telling the client how many attempts were made.
  - **No interceptor double-logging**: the retry engine calls fetch with the existing `x-cc-viewer-trace` header so the interceptor records every attempt; model replacement (`resolveProfileModel`) is applied by the engine itself before the first attempt (interceptor re-runs it on trace requests as an idempotent no-op). Network-proxy dispatcher (`getProxyDispatcher`) is still threaded through so `http_proxy`/`https_proxy` keep working.
  - **Config**: env vars `CCV_PROXY_RETRY_MODE` (off/serial/race/stagger), `CCV_PROXY_RETRY_STATUS_CODES`, `CCV_PROXY_RETRY_INTERVAL_MS`, `CCV_PROXY_RETRY_INTERVAL_429_MS`, `CCV_PROXY_MAX_RETRIES` (0=unlimited), `CCV_PROXY_MAX_CONCURRENT`, and `CCV_PROXY_RETRY_DURATION_MS` (total deadline safety net). Runtime hot-reload via `retry-config.json` (watchFile 1.5s cross-process sync); UI editable via the new RetryConfigModal.
  - 24 new `ui.retryConfig.*` + 5 `server.proxyStats.*` i18n keys × 18 locales. Tests: `test/proxy-retry.test.js` (parseRetryAfter/shouldRetryStatus/extractModel/applyModelReplacement/resolveRetryConfig + executeRequest off/serial/race/stagger with mocked fetch).

- fix(proxy-retry): **connectTimeoutMs=0 dropped the AbortController signal** — `singleFetch` overwrote `opts.signal` with `timeoutCtl?.signal`; when `connectTimeoutMs===0` (UI `min:0`) `timeoutCtl` stayed `null`, so the race/stagger cancel signal never reached `fetch` and aborted losers kept running (socket leak). Now falls back to `opts.signal` when no timeout controller exists. New race-mode test asserts `fetch` still receives a real signal at `connectTimeoutMs:0`.
- fix(proxy-retry): **exhausted race/stagger returned a hardcoded 503** — `lastFailedResponse()` always returned 503 regardless of the real last upstream status (e.g. 429), so the client and stats got a wrong failure code. race/stagger now thread the real last failed response and return its status; `executeRequest` reports the true `upstreamStatus`. Existing "全部失败 → 放弃" 503 tests still pass; new 429-exhaustion test asserts `finalStatus===429` + `upstreamStatus===429`.
- fix(proxy-retry): **upstreamStatus was always equal to finalStatus** — collapsing the "upstream availability" vs "downstream availability" split to the same number. `upstreamStatus` now reflects the real last upstream response status tracked through each mode (serial/race/stagger), so the dual-availability cards differ as designed.
- fix(proxy-retry): **maxRetries=0 meant infinite retries with no total cap** — a persistently-overloaded upstream could loop forever. Added a `maxRetryDurationMs` deadline safety net (default 4h, env `CCV_PROXY_RETRY_DURATION_MS`, UI-editable) checked in serial/race/stagger; `maxRetries=0` still retries until success but stops at the deadline, so unattended congested-service tasks don't hang forever. New `validateRetryField` case + deadline test (Date.now monkeypatch).
- fix(proxy-retry): **stagger first wave was a race burst** — the initial fill launched all `maxConcurrent` requests synchronously (the "按 interval 交错" block was empty). Replaced with a unified scheduler that staggers the first wave by `retryIntervalMs` like subsequent refills. New test asserts an `interval`-delayed `setTimeout` is scheduled.
- fix(proxy-retry): **consecutive429 was dead state** — incremented in stagger but never read. Wired to adaptive backoff: consecutive 429s grow the stagger interval exponentially (`retryInterval429Ms * 2^min(consecutive429,6)`), so a rate-limited upstream isn't hammered. New `compute429BackoffMs` helper + test.
- fix(proxy-retry): **trace-vs-internal doc/code contradiction** — the file header and `proxy.js` comment claimed the retry fetch used `x-cc-viewer-internal` (passthrough, no logging, no model replacement), but `singleFetch` actually sets `x-cc-viewer-trace` (records every attempt, re-runs `resolveProfileModel` — idempotent no-op). Corrected the comments to match the intentional behavior; also fixes the stale "x-cc-viewer-internal" claim in the 1.6.341 changelog note above.
- fix(ui): **RetryConfigModal showed "saved" before the POST resolved** — `handleSave` now `await`s `onConfigChange`; `AppBase.handleRetryConfigChange` returns the POST promise (still optimistic + rollback + `message.error` on failure). Success toast + modal close happen only after the server confirms; on rejection the modal stays open for retry.
- chore(test): registered `RetryConfigModal.jsx` in `test/modal-mask.test.js`'s `EXPECTED_CONSUMERS` (it consumes `BLUR_MASK_STYLE` like the other six settings modals — deliberate, count six→seven).
- fix(proxy-retry): **RetryConfigModal save button had no feedback** — `handleSave` called `onConfigChange` but neither closed the modal nor showed a success toast, so users thought the button was dead. Now closes the modal + shows `ui.retryConfig.saved` after POST. Added the missing `handleRetryConfigChange` handler in `AppBase` (optimistic setState + rollback on failure) and wired `retryConfig`/`retryDefaults`/`onRetryConfigChange` from `App.jsx` → `AppHeader` (the modal rendered but could not save because the prop chain was broken). 2 new i18n keys (`ui.retryConfig.saved`, `ui.retryConfig.saveFail`) × 18 locales.
- fix(proxy-retry): **Hop-by-hop headers blocked LLM retries** — `handleLlmApiRequest` forwarded the inbound `transfer-encoding: chunked` / `content-length` headers to undici, but the body had already been buffered to a full `Buffer`, so undici rejected every retry with `invalid transfer-encoding header` (status 0, 502 to the client). Now strips `transfer-encoding`/`connection`/`content-length` (case-insensitive) before handing options to the retry engine; covered by a new chunked-TE live-proxy test in `test/proxy-server.test.js`.

- feat(proxy): **Per-day proxy retry statistics** — every proxied LLM request records a detail line (`attempts`/`retries`/`upstream_status`/`final_status`/`duration_ms`/`retry_codes`/`succeeded`/`profile_id`/`profile_name`) to a per-day `proxy_YYYY-MM-DD.jsonl` shard under `LOG_DIR/<project>/`. Disable with `CCV_PROXY_STATS=off`.
  - **Stats integration**: the existing `stats-worker` (Worker thread) scans `proxy_*.jsonl` alongside the session JSONL and merges an aggregate into `<project>/<project>.json` under a new top-level `proxyStats` field (`STATS_VERSION` bumped to 12 forces a rebuild). Aggregate covers upstream-vs-downstream availability (dual-caliber: first-attempt success rate vs final success rate), P50/P95/P99/max/avg duration, current streak + worst failure streak, retry-count distribution, upstream error-code distribution, by-model/by-path/by-profile breakdowns, slowest/fastest request, and recent records — all as pure functions in `server/lib/proxy-stats.js`.
  - **HTTP API + UI**: `GET /api/proxy-stats` and `POST /api/refresh-proxy-stats` (new `server/routes/proxy-stats.js`). A new `?view=proxy-stats` query-param route renders a dedicated `<ProxyStatsPage>` (lazy-loaded, Ant Design only — no ECharts) with overview cards, availability analysis, retry distribution, duration analysis, by-model/by-path/by-profile tables, and a recent-records table (15s auto-refresh). Entry point: a "Proxy Retry Stats" toggle button in the AppHeader.
  - 37 new `ui.proxyStats.*` i18n keys × 18 locales. Tests: `test/proxy-stats.test.js` (buildRecord/percentile/computeStreak/aggregateRecords dual-availability/streak/byModel/byPath/byProfile/retryDistribution + incremental cache).

- perf(proxy-stats): **aggregateProxyStats full-rescanned every proxy detail file per request** — ignored the `existing` param. Added file-level incremental caching (`mergeProxyFileCache` pure helper in `proxy-stats.js`): unchanged `proxy_YYYY-MM-DD.jsonl` shards (matched by size+mtime) reuse cached records, only changed/new files re-parse. The `proxyStats` field rides the `STATS_VERSION` 12 rebuild. 6 new cache tests.
- perf(proxy-stats): **two P1 findings from the 6-role review adopted.** (1) `notifyProxyStats` had no debounce — every proxied LLM request posted a worker message that re-aggregated the whole project (the session-log path has the log-watcher debounce, the proxy path had none; O(N²) over a busy day). Now a 2s trailing coalesce: the first notify schedules a flush, further notifies within the window only update the pending file; the timer is `unref()`ed so shutdown is never held open. (2) The per-file records cache was persisted as `proxyStatsFiles` inside `<project>.json` — every raw record duplicated on disk (unbounded growth), every stats update rewrote it and every `GET /api/proxy-stats` re-parsed it. The cache now lives in worker memory only (`_proxyCacheByDir`); the JSON carries just the aggregated `proxyStats`, and a worker restart simply re-parses the shards once.
- fix(ui): **ProxyStatsPage poll failure wiped the whole panel** (review P1) — the fetch `.catch` did `setData(null)`, so one transient network blip / 5xx during the 15s auto-refresh collapsed already-rendered stats to the empty state, and the error was silently swallowed (CLAUDE.md `reportSwallowed` rule). Failures now keep the last rendered data and report via `reportSwallowed('proxyStats.fetch', err)`; non-OK responses throw instead of masquerading as "no data".
- fix(proxy-stats): **seven P2 findings from the 6-role review adopted.** (1) `upstream_status` was hard-wired to `final_status` in `handleLlmApiRequest` — the `upstreamStatus` that `executeRequest` already returns was never destructured, so the schema's dual-status distinction (real last upstream code vs code returned to the client on race/stagger fallbacks) was dead on arrival; now wired through with a `?? finalStatus` fallback. (2) `appendRecord` did a synchronous `mkdirSync` + `appendFileSync` on the proxy hot path before the first response byte; it now writes through the shared `AsyncWriteQueue` (ordered, sync-fallback on process exit via `flushRecords`) and caches directory creation per process. (3) Dependency inversion: `proxy.js` no longer dynamically `import('./server.js')` to reach the statsWorker (a future proxy-only process would have booted a second viewer via module side effects) — `server.js` registers its debounced notifier through the new `setProxyStatsListener`/`emitProxyStatsUpdate` registry in `proxy-stats.js`; no listener → no-op. (4) `POST /api/refresh-proxy-stats` coalesces concurrent calls: a module-level latch shares ONE scan + ONE worker listener among all in-flight requests (was: one 30s listener per request piling up, any `scan-all-done` cross-resolving other requests' waits, and N floods = N full scans). (5) Retention: opt-in `CCV_PROXY_STATS_RETAIN_DAYS=N` prunes `proxy_YYYY-MM-DD.jsonl` shards dated older than N days during worker scans (strict filename parse — unparsable names never deleted; OFF by default so nothing is ever removed without the user choosing it). (6) `ProxyStatsPage.module.css` wrote a bare `.ant-table-wrapper` inside a CSS Module — the class got hashed and the rule never matched (uneven table widths); now `:global(.ant-table-wrapper)`. (7) The ProxyStats header toggle is now gated on `_isProxyMode()` (non-built-in profile active, or Default pointing at a non-official endpoint — same test as ProxyModal's Max warning) for both the web button and the Electron tab-bar model, and its icon switched `ApiOutlined`→`LineChartOutlined` (was colliding with plugin-management). Tests: +1 route case (concurrent-refresh coalescing: one scan/one listener/all waiters resolved/latch resets), +2 worker cases (retention prunes beyond-window shard & keeps within-window; no env → nothing deleted), +2 lib cases (appendRecord async write + auto-mkdir + flush ordering; notifier no-op/forward/error-containment).
- test(proxy-stats): **wiring-layer coverage** (review P1 — the pure aggregation layer was well-tested, the integration layer had zero): new `test/api-proxy-stats.test.js` (9 cases: GET 404-no-project / null-no-file / 200-with-field / null-pre-v12 / 500-corrupt-JSON; POST starts-worker+scan-all / 200-on-done+listener-removed / ignores-unrelated-messages / 500-no-worker) and `test/stats-worker-proxy.test.js` (5 worker-thread cases: cross-day shard merge + no-persisted-cache invariant, corrupt-line skip, append+re-aggregate through the memory cache in one worker, proxy-only project still writes stats, session-only project gets empty proxyStats).
- perf(proxy): **per-request `import('./server.js')`** cached into a module-level promise (`_notifyProxyStats`); failures now log under `CCV_DEBUG` instead of being silently swallowed (stats ingest is a diagnostic side effect).
- fix(ui): **ProxyStatsPage column titles were hardcoded English** — 'Path'/'Model'/'Method'/'Time'/'Status' bypassed `t()`. Replaced with 5 new `ui.proxyStats.col*` i18n keys × 18 locales (non-en users now see translated headers).
- fix(ui): **ProxyStatsPage `goBack` did a full page reload** — ignored the `onBack` prop already passed from `App.jsx`. Now calls `onBack` (in-app state toggle, no reload) when present, falling back to `window.location.search=''` only for the standalone `?view=proxy-stats` entry.
- feat(proxy-stats): **Per-profile stats** — `buildRecord` now carries `profile_id`/`profile_name` (from `interceptor._activeProfile`, fallback `default`/`Default`), `aggregateRecords` groups a new `byProfile` array (requests/retries/upstream-vs-downstream availability/P95 + carried `profile_name`), and `ProxyStatsPage` renders a `byProfile` table after the byPath table. End-to-end verified: a profile pointing at a mock upstream records the profile id/name on the detail line, retries fire (503→200, `x-forward-attempts: 2`), and the aggregate surfaces the profile in `byProfile`. 1 new i18n key (`ui.proxyStats.byProfile`) × 18 locales; 2 new `proxy-stats.test.js` cases (buildRecord profile fields + byProfile aggregation).

- fix(proxy-retry): **five P1 findings from a 7-role review adopted.** (1) `raceMode` no longer gates a round on `Promise.all`: the round resolves the moment ANY attempt succeeds and the still-pending losers are aborted right then — previously the "winner" waited for the slowest header arrival and the loser `abort()` calls fired only after every attempt had already settled (no-ops), so all N hedged requests ran to completion and billed every round. (2) `singleFetch` composes the external abort signal with the timeout via `AbortSignal.any` for the WHOLE response lifetime — the old listener-bridge was torn down in `finally` the instant fetch resolved (headers in), which made a loser's already-streaming body un-cancellable whenever `connectTimeoutMs > 0` (the default). (3) Client disconnects now propagate: `handleLlmApiRequest` arms a `res 'close'` AbortController threaded through `executeRequest` into every mode's loop conditions, in-flight attempts, and retry sleeps (`sleep` is abortable and waits are clamped to the total-duration deadline, so a huge upstream `Retry-After` can no longer pin an abandoned request) — previously an abandoned request kept hammering (and billing) the upstream for up to `maxRetryDurationMs` (4h default). (4) mode `off` is truly backward-compatible again: the legacy pass-through had no time-to-headers bound, but the engine imposed the 10s `connectTimeoutMs` on every LLM request even with retry disabled, aborting non-streaming completions that hold headers past 10s into a brand-new 502 — the timeout now applies only when a retry mode is active. (5) `POST /api/retry-config` is `isLocal`-gated (403, mirroring `ccswitchImportPost`): retry config lands in a cross-process hot-reloaded file, so a LAN client could flip the host into `race`×high-concurrency and multiply the HOST's paid upstream traffic machine-wide. Also folded in from the same review: a single-winner latch in `staggerMode` (two same-tick 200s could overwrite `resolved` with a body the first winner's cleanup had just aborted — truncated 200 to the client), failed-attempt bodies are drained via `discardBody` in race/stagger (undrained bodies pinned upstream sockets exactly when retries are most active; serial already did this, now before the wait instead of after), and race-round waits derive `Retry-After` from the last REAL failure instead of `results[0]` (which could be a headerless network error). Coverage: new `test/proxy-retry-cancel.test.js` (9 cases) with a deferred, signal-aware fetch mock — the original suite's instant/signal-blind mock made every one of these properties unobservable (deleting all `abort()` calls kept it green) — pinning winner-before-stragglers + loser aborts, double-win body discard, client-disconnect teardown across all three modes, off-mode signal-less single-attempt, and failure-body drain; new `test/api-retry-config.test.js` (403 gate writes nothing, 400 shape, validated 0o600 write + live-binding refresh + SSE `retry_config` broadcast); and an end-to-end live-proxy case (529×2 → 200 with `X-Forward-Attempts: 3`) in `test/proxy-server.test.js`.

- feat(proxy): **Import providers from cc-switch** — reads AI provider credentials (baseURL/authToken/model mappings) from the local [cc-switch](https://github.com/farion1231/cc-switch) Tauri app's SQLite database and auto-generates cc-viewer proxy profiles. Cross-platform path detection probes `~/.cc-switch/cc-switch.db` **first on every platform** (cc-switch hardcodes this path via `get_app_config_dir()` in its `config.rs` on mac/linux/windows; the Tauri identifier does not affect the DB path), with platform-specific Tauri app-data paths (`~/Library/Application Support/cc-switch/`, `%APPDATA%\cc-switch\`, `~/.local/share/cc-switch/`) kept only as low-priority legacy fallbacks so a stale leftover there can never shadow the real DB. Opens `cc-switch.db` in **read-only** mode (no SQLITE_BUSY lock when cc-switch is running), queries the `providers` table for `app_type='claude'` rows, and maps `settings_config.env` → cc-viewer profile fields (`ANTHROPIC_BASE_URL`→`baseURL`, `ANTHROPIC_AUTH_TOKEN`/`ANTHROPIC_API_KEY`→`apiKey`, `ANTHROPIC_MODEL` + the three family-model fields, ignoring the `_NAME` suffixed variants; `CLAUDE_CODE_EFFORT_LEVEL`→`effort` so a user's effort toggle is not silently dropped on import). Codex providers are skipped (incompatible auth format). Imported profiles get a `ccs_` id prefix and `source: 'cc-switch'` marker; a `mergeImportedProfiles` pure function updates existing `ccs_` entries (credential refresh) and appends new ones while **leaving user-created `proxy_` profiles untouched** — deleted-from-cc-switch entries are pruned. New `server/lib/ccswitch-import.js` (pure functions, fully unit-tested against the real db); `GET /api/ccswitch-providers` (preview, masked off-host) + `POST /api/ccswitch-import` (local-only merge + SSE `proxy_profile` broadcast); a "从 cc-switch 导入" button in ProxyModal. 4 new `ui.proxy.ccswitch*` i18n keys × 18 locales; `test/ccswitch-import.test.js` (25 cases incl. live-db integration + cross-platform path-priority injection).
  - fix(cc-switch-import): **the import reported a misleading `providers table not found`** whenever the DB was unreadable. The `sqlite_master` existence query's inner `catch {}` swallowed the real error (e.g. `file is not a database` for a corrupt/non-SQLite `cc-switch.db`) and collapsed every failure into the generic message, so the user could not tell a corrupt file from a genuine schema mismatch. The catch is removed — a throw now propagates to the existing outer catch, which surfaces `query failed: <real message>`; the genuine table-missing case reports `providers table not found in <resolved path>` (naming the file so a stale leftover at a probed path is distinguishable from the real cc-switch DB). Tests: a non-SQLite file asserts the error is *not* the masked string and exposes the real cause; a valid-but-tableless DB asserts the distinct `providers table not found in <path>` message.
  - fix(cc-switch-import): **five P1 findings from a 6-role review adopted.** (1) A corrupt/unparseable existing `profile.json` no longer wipes user-created proxies: the import previously swallowed the parse error, merged into an empty base, and overwrote the file with only `ccs_` entries — it now ABORTS with `ok:false` (`reportSwallowed('ccswitch-import.read-existing')`), and a parse to a non-object shape aborts the same way; the on-disk file is left byte-identical. (2) The client no longer misreports 403/400 as success: those response shapes carry no `imported`/`updated` counters, so the old `data.imported === 0` heuristic fell through to the green "Imported 0, updated 0" toast — success is now decided strictly on `resp.ok && data.ok === true`, and every server error path (403 gate, 400 exception) carries `ok:false`. (3) `mergeImportedProfiles` now upholds the same `max`-invariant as `proxyProfilesPost`: the built-in Default is seeded at the front when missing (a fresh install importing before ever saving a proxy used to write a list with no Default option), and existing id-less entries are preserved instead of silently dropped. (4) The Node floor mismatch is surfaced instead of silent: `node:sqlite` needs Node ≥ 22.5 (`--experimental-sqlite`) / ≥ 23.4 unflagged while the project floor is 20.14 — the unavailable-runtime error now names the requirement and ProxyModal maps it to a dedicated localized message (`ui.proxy.ccswitchNodeUnsupported` × 18 locales) instead of the misleading "cc-switch not detected"; the degradation contract is pinned by a test via the new `_setDatabaseSyncForTest` hook (CI runs Node 24, so the sqlite suites are exercised there). (5) The two HTTP endpoints — previously untested — get route coverage in `test/api-ccswitch-import.test.js` (fixture SQLite db under an injected HOME, no real cc-switch needed): local-only 403 gate writes nothing, `ok:false` contract on 400, first-import max seeding + `0o600` + credential-free SSE `refresh` broadcast, re-import preserve/prune semantics, corrupt/non-object `profile.json` abort leaves the file untouched, and off-host GET masking never leaks the plaintext key.
  - ui(cc-switch-import): ProxyModal footer buttons are now side-by-side — "从 cc-switch 导入" on the left, "+ 添加代理" on the right (each half-width) instead of stacked full-width rows; the explanatory hint line under the import button is removed together with its now-unused `ui.proxy.ccswitchImportHint` i18n key (×18 locales).
  - fix(cc-switch-import): **a stale/empty leftover `cc-switch.db` at a platform-specific probe path could shadow the real DB**. `candidateDbPaths()` probed `~/Library/Application Support/cc-switch/`, `%APPDATA%\cc-switch\`, and `~/.local/share/cc-switch/` *before* `~/.cc-switch/cc-switch.db`, but cc-switch never writes to those Tauri app-data paths — a leftover file there was matched first and yielded `providers table not found`. `~/.cc-switch/cc-switch.db` is now the primary probe on all platforms; the platform paths are demoted to legacy fallbacks. `candidateDbPaths()` was refactored to accept an injectable `{plat, home, env}` and exported as `_candidateDbPathsForTest` so the win32/darwin priority ordering is exercised on any test host (previously zero coverage on non-linux branches); new cross-platform tests assert the primary path wins and a stale legacy file cannot shadow it, using a neutral home value (no hardcoded username).

### Fix: a user-supplied `--settings` launch arg silently disabled traffic capture

- **Root cause (empirically pinned on claude 2.1.212):** claude's argv parser is last-wins for duplicate `--settings` — the earlier flag is discarded wholesale, with no merge or warning. cc-viewer prepends its injected `--settings {"env":{"ANTHROPIC_BASE_URL":…}}` before user launch args (both spawn paths: `pty-manager.js` and `ccv run`'s `cli.js`), so any user `--settings` in workspace launch args / CLI passthrough clobbered the injected proxy override (capture silently broke whenever the user's settings defined `ANTHROPIC_BASE_URL`) and, on the IM-worker path, the `CCV_IM_DENY` `permissions.deny` hardening.
- **Fix — single merged flag:** new pure helper `server/lib/settings-merge.js` (`mergeSettingsIntoArgs`) extracts the user's `--settings` occurrences and folds the last one into the injected settings object, emitting ONE `--settings`: injected keys win (`env` shallow-merged with `ANTHROPIC_BASE_URL` forced; `permissions.deny` unioned, user `allow`/`ask` kept verbatim), every other user key rides along untouched (no deep merge — `hooks`/`statusLine` stay user-owned). Values load like claude does: inline JSON or a settings file path resolved against the spawn cwd, BOM-stripped, strict JSON.
- **Claude argv-semantics parity, pinned by probe-server experiments:** flags after `--` are prompt text (scan stops there); `--settings --print` consumes the option-like token as its value exactly like claude; a trailing valueless `--settings` is left in place so claude surfaces its own "argument missing" error; an empty `--settings=` — which claude accepts silently yet still lets clobber earlier flags — is always stripped.
- **Merge runs before cc-viewer's own injected flags.** On both spawn paths the merge scans the RAW user args first, then `--thinking-display` / `--system-prompt-file` args are appended. Otherwise a trailing valueless user `--settings` would consume an injected token as its value — silently dropping the injection and leaking a stray bareword to claude.
- **Declared behavior change (release note):** a user whose `--settings` deliberately defines its own `ANTHROPIC_BASE_URL` now has it silently overridden by the injected proxy URL — capture must win by design, and a successfully-loaded file fires no warning, so this line is the explicit signal (review P2).
- **Failure policy (injection must never block spawn):** an unloadable user value (unreadable file, invalid JSON, non-object) is dropped with a warning and claude launches with the injected settings only. The warning is localized via a new `cli.settingsMergeFailed` key (all 18 locales) on both surfaces: the embedded terminal via `emitSpawnNotice` (post-spawn, so the boot-time buffer reset can't swallow it; suppressed on internal respawns; the accompanying English `console.warn` is composed from the same key via `tFor(..., 'en', …)`, so there is no duplicated English sentence to drift) and stderr on the `ccv run` path, which merges for the claude binary only — other tools' own `--settings` args are never touched.
- **Failure surface is content-free and control-char-safe.** A user-pointed settings file is read defensively: `statSync` rejects non-regular files (blocks a `--settings /dev/zero` event-loop hang) and a 1 MB size gate caps the read; all read/parse failures collapse to generic reasons that never echo file bytes or the resolved path (the warning lands in the client-readable terminal buffer, so a raw error would be a file-probing oracle). The reported `value`/`reason` have C0 control chars stripped so a crafted `--settings` cannot inject ANSI escapes into the embedded xterm.
- Coverage: `test/settings-merge.test.js` (merge/priority/union semantics, claude-parity argv shapes, byte-identical passthrough for the no-user-flag path incl. the IM deny object, content-failure matrix, hostile non-string argv, and a security-hardening block: no file-content/path leak, non-regular-file refusal, size gate, ANSI stripping), end-to-end `spawnClaude` cases in `test/pty-manager-gap.test.js` (exactly one merged `--settings`; warning reaches the terminal buffer; trailing user `--settings` does not eat the injected `--thinking-display`), and CLI-tier `ccv run` cases in `test/cli-modes.test.js` (merge, unloadable-value warning on stderr, non-claude gate).
- Two review rounds (five perspectives each). Round 1 adopted P1+P2: CLI run-path test coverage, localized terminal notice, deny-fallback/non-object-env branch pins, warning-glyph consistency. Round 2 (on the committed change) adopted the injection-order fix, the file-read info-leak/DoS/ANSI hardening, and de-duplicating the English warning. P3 backlog: `--settings` followed by a literal `--` consumed as value, `console.warn` respawn duplication, centralizing flag emission in the helper, Windows cmdline length when inlining a large settings file.

### Fix: 4GB main-thread OOM when a v1→v2 migration promotes its sessions

- **Root cause (crash-stack + code forensics):** the migration worker itself streams v1 input and was never the leak. When `convertProject` finishes, its promote loop renames every converted session into `sessions/` — the directory the main thread's `V2LiveFeed` watches. Each promoted dir kept its staging-era birthtime (after feed start), so the feed attached it as a *brand-new live session* and replayed its ENTIRE history from byte 0: full synthesis, an unconditional `JSON.parse(JSON.stringify(entry))` round-trip per item (checkpoint items carry the whole accumulated conversation), and O(N²) reconstructor allocation churn — all inside the 5s safety-poll `setInterval` / 80ms debounce `setTimeout`, matching the reported `RunTimers → JsonStringify` fatal stack exactly. A multi-GB project pinned ~its whole content in the main heap and died at the ~4GB default limit (#129's streaming reads don't apply: they guard oversized lines read from disk, not giant arrays assembled in memory).
- **Fix — convert output never live-replays:** `_attach` now reads the session's `meta.json`; `origin:'convert'` (stamped by the converter since S8) attaches **seeked to EOF** — journal, responses, and every pre-existing conv epoch cursor start at the current file size, so nothing is read, synthesized, cloned, or broadcast (the cold-load channel owns migrated history; a theoretical later append still flows since it lands past the seeked offsets). No per-dir fs.watch is armed for these dead dirs (a promote can bring hundreds at once — one fd each). An unreadable `meta.json` (abnormal: it is written synchronously before the journal's first drain) never falls through to a broadcast replay: treated as convert output while a conversion is running (same-process heuristic — the converter worker runs in the server process), seeded suppressed otherwise (a suppressed seed still reads and synthesizes, but stays off the broadcast path and is single-session-bounded).
- **Idle cursor eviction:** an attached session whose journal hasn't moved for 10 minutes is detached from the feed, releasing its synthesizer/reconstructor/`_v3PrevMain` retained state (previously `_sessions` never evicted — post-migration the feed held ~the whole project forever). Re-attach self-heals via the existing mtime-bump scan; the leader's own `tick()` nudge now re-attaches a previously-seen dir with history SUPPRESSED (it used to replay the whole session through the broadcast path — the same OOM shape resurfacing through normal idle-then-resume usage). Two review findings folded in: a cursor with an OPEN request is never evicted (the journal is only touched at request start/completion, so a single >10min turn looked "idle" and eviction would have stranded its already-broadcast placeholder — the feed now tracks open req seqs off the journal lines it already parses), and the trade is documented: an evicted large session re-synthesizes once (suppressed, single-session-bounded) on its next resume.
- **SSE senders zero-client short-circuit:** all four broadcast helpers (`sendToClients` & co.) built their `JSON.stringify` payload before checking for consumers — with no tab open, every reconstructed full-messages entry was serialized for nothing. They now return immediately when no client is connected.
- Coverage: promote-simulation test (staging write → `renameSync` into `sessions/` → safety-poll discovery) pinning zero frames + EOF-seeked cursors + post-promote append delivery; meta-unreadable fallback (both convert-running and not); eviction + `tick()` re-attach no-replay with live increments after; a stringify-landmine pin on the zero-client short-circuit. Backlog: streaming verify (`readSession` still materializes one whole session), per-file eviction of completed sessions in the converter's shared `V2Writer`, seek-to-EOF for the generic suppressed seed (needs baseline semantics work).

### Fix: in-terminal /resume kept writing (and associating) the OLD session

- **Root cause:** an in-terminal `/resume` switches the running claude to a past conversation while the wire `metadata.user_id.session_id` stays the SAME — the V2Writer's same-sid map hit kept routing the resumed conversation into the OLD session dir (grafted as `tail-mismatch` snapshots; 130 such fingerprints found in real logs), and the panel — keyed on `_seqEpoch = v2:<dir identity>` — never switched. No wire-level signal exists for the switch; launch-time `-c` adoption never fires mid-session.
- **Fix — SessionStart hook bridge + targeted re-bind:** a fourth cc-viewer-managed hook (`SessionStart`, all sources — the server gates) runs the new `server/lib/session-start-bridge.js` (same loopback + internal-token + always-exit-0 + clean-stdout contract as turn-end-bridge; SessionStart stdout is claude's context-injection channel, so silence is load-bearing) → `POST /api/session-start-notify` → `interceptor.markSessionStart` (gates `source==='resume'`, drops cross-project cwd, extracts the transcript basename) → `V2Writer.beginResumeSwitch({transcriptUuid, hookSid})`. The pending switch is consumed by the next REAL main request (countTokens/heartbeat probes excluded) regardless of its sid — covering both the observed same-sid wire behavior and a fresh-sid one: the writer re-binds routing to the resumed conversation's RECORDED dir (resolved by transcript uuid, identity preserved via meta.sessionId → the log re-joins its original folder and `_seqEpoch` continues that conversation) or, when never recorded, a fresh `<ts>_<hookSid>` dir. The old binding is dropped and its owner.lock released (that conversation ended with SessionEnd); the target's claim is acquired atomically first — a target held by another LIVE window falls back to a fresh dir (fork semantics, same conflict rule as `-c` adoption). Downstream needs nothing: writer tick → live-feed attach → epoch boundary → panel switch, the exact chain `-c` adoption already rides.
- Degradation: hook absent/removed → today's behavior, no errors. Injected mode (claude importing the interceptor directly) has no `CCVIEWER_PORT`, so ALL hook bridges — including the existing turn-end/ask/perm ones — already no-op there; the CLI `ccv` path is where this works. A resumed conversation never recorded by ccv (or whose v2 identity predates its transcript lineage) lands in a fresh dir — no worse than before; transcript-lineage mapping is backlog, as are `source:'clear'` wiring and a SessionEnd bridge.
- Coverage: new `test/session-start-bridge.test.js` (spawn-as-child: silent no-op without port, payload/token forwarding, clean stdout, refusal/timeout always exit 0); new `test/v2-resume-switch.test.js` (same-sid re-join with identity/claim transfer + old-claim release + continuity, never-recorded → `<ts>_<hookSid>`, live-foreign target → fresh dir, dead-owner recycle, fresh-sid variant, probe/heartbeat non-consumption, last-wins + resetSessions clear); ensure-hooks suites extended (SessionStart injection idempotence, third-party coexistence, stale purge, removeAll); route 403/400/200 + dispatch-throw containment in `test/branch-routes-events.test.js`; markSessionStart wiring (source gate / cwd guard / uuid extraction) in `test/interceptor-continuation-sync.test.js`.

### Fix: parallel windows on one project cross-read (and cross-wrote) each other's logs

- **Root cause:** every ccv window (one process = V2Writer + viewer server) writes into the shared `LOG_DIR/<project>/sessions/` root, and three read/write paths had no notion of per-process ownership: the live feed follows EVERY session dir under the root (deliberate, for teammate/IM cross-process producers — but it also broadcast a parallel window's traffic, and the frontend auto-switches on the new `_seqEpoch`); the cold-load fallback (`getLiveLogSource` → `latestMainSessionDir`) serves the project-wide newest main session, which is frequently the other window's; and `-c` folder adoption picks that same "latest main" dir — two writers appending to ONE journal, physical log interleave.
- **Fix — per-session live-owner claim (`owner.lock`, pid-liveness validity):** the writing process claims each session dir it creates/adopts with an `owner.lock` `{pid, startedAt}` sidecar (new `server/lib/v2/session-owner.js`). The file is only a pointer — the claim's validity is "the owning process is alive" (`process.kill(pid,0)`, kernel state), so a crashed window's claim expires with its pid: no heartbeat, no TTL, and a dir can never be locked forever (the user-required in-memory-marker semantics; same liveness model as `im-lock.js`). Claims are only written by MAIN interactive leaders — teammate writers, IM workers (`CCV_IM_PLATFORM`), and the offline converter (staging `sessionsDirName`) stay unclaimed so every project viewer keeps following them, and history stays universally readable (a dead owner's dir is plain unowned data; list/replay/export surfaces are untouched).
- **The three consumers:** `latestMainSession` gained `skipForeignLive` (skips candidates claimed by another live pid) — the cold-load fallback and adoption both pass it; the live feed's `_attach` refuses foreign-live dirs (checked BEFORE the discard gate so they never enter `_discardGated`, whose delete side-effect would un-suppress history later) and the safety tick re-checks ATTACHED dirs, detaching one that turns foreign-owned after the fact (an unowned dir adopted by another window mid-follow); adoption acquires the claim ATOMICALLY (`wx` create-exclusive, dead-lock recycling à la `acquireImLock`) BEFORE committing, so two simultaneous `ccv -c` launches racing onto the same dead-owned dir get exactly one adopter — the loser (like any launch whose target is live-foreign) mints a fresh folder, which matches Claude Code's own continue/fork semantics (fresh wire session_id per continue; official isolation is `--fork-session`).
- **Error-direction asymmetry (deliberate):** acquire treats an unreadable/half-written lock as HELD (worst case: a fresh dir — never two writers on one journal); the read predicate `isForeignLiveOwned` treats it as UNOWNED (a torn crash residue must never permanently gate a dir out of live/cold-load). Claims release synchronously at the head of `close()` (ahead of the 2s-bounded queue-drain race) and on `resetSessions()` (workspace switch → the dormant dir becomes legitimately adoptable). Known accepted limits: pid reuse can briefly mark a crashed window's dir "in use" (self-heals when the recycled pid exits; nothing is lost — the dir just isn't auto-followed/adopted meanwhile); shared LOG_DIR across hosts or pid namespaces (network mounts, containers) can't be liveness-checked and keeps today's behavior; and the claim is a cooperative/advisory lock — isolation holds only when BOTH parallel windows run a version that honors owner.lock (an older ccv ignores it and keeps the pre-fix cross-read behavior).
- Coverage: new `test/v2-session-owner.test.js` (acquire arbitration incl. the two-process dead-lock race, identity-checked release, asymmetry pins, real `kill(0)` probe); session-select foreign-live skip / dead-owner selectable / only-candidate-foreign → intentional empty cold load; live-feed foreign gate, attached-then-adopted detach, owner-death re-attach with history suppressed (no `_discardGated` flood); adoption refusal onto a live-foreign dir, dead-claim recycling with claim transfer + release-on-close, idempotent self-claim; V2Writer claim lifecycle (sync release ahead of a hung drain, teammate/IM/converter never claim).

### Empty "—" sessions: root cause + read-side discard everywhere

- **Root cause (forensics on real data):** the empty ~2.6KB sessions with a "—" overview are minted by Claude Code's own **quota probes** (`max_tokens:1`, a single `'quota'` user message, no system/tools) — each probe carries a **throwaway session_id** (fired at CLI launches and agent-team spawns), and the v2 store creates one dir per sid. Not residue of anything launching ccv; the current mechanism inherently produces them. Verified across the whole LOG_DIR: every main-less session (18/18 across two projects) was exactly such a single-probe dir; every real session has a `kind:'main'` req (own sessions) or `meta.leader` (teammates).
- **Read-side discard (the fix):** new shared predicate `isDiscardableSession` (server/lib/v2/session-select.js — reuses the bounded streaming journal scan; wide 8MB budget so idle-heartbeat noise can never push a real session's first main past it): discard ⟺ no `meta.leader` AND no `kind:'main'|'teammate'` req. Applied at every surface so these dirs never participate in any logic: log-management list (the modal), `listV2Sessions` rows (a `discard` flag), IM latest-log pick, workspace `sessionCount` (drives the auto `-c` heuristic), the stats worker (safe against stale cached probe units via the `STATS_VERSION` bump — see below), the live feed's attach gate (single choke point in `_attach`; self-heals via tick retry / 5s safety poll once a dir gains its first main), and teammate-leader candidate selection. Write side is untouched (a probe sid can't be distinguished from a nascent real session at write time) — the predicate is read-only and self-healing.
- **Two collateral bugs fixed by the same gate:** (1) probe dirs could win the leaderless-teammate attribution tie-break (`findTeammateSessionDirs`) and steal a teammate's traffic from the real leader's folded stream; (2) a probe-only workspace counted `logCount>0` and auto-continued (`-c`) into a conversation that doesn't exist. The IM 对话记录 modal likewise no longer opens on a probe session.
- Direct addressing (`validateLogPath` / `v2:` refs) deliberately still resolves hidden dirs — the soft-delete/recycle machinery depends on it. Disk residue (~2.6KB per probe) stays put; an opt-in auto-reap into the existing recycle folder is backlog.
- Final 6-perspective team review (architect/regression/quality/tests/compat/security) adopted P1+P2: the streaming reader's per-call chunk buffer is now capped to the file size (a fixed zero-filled 8MB alloc per KB-scale journal was a ~2600x allocation regression on startup scans); `listV2Sessions`' inline discard verdict now CONFIRMS through the canonical predicate so a Windows file lock (EBUSY/EPERM swallowed into zero lines) can never mark a real session discardable in the log list / IM pick; a dir once refused by the live-feed discard gate re-attaches with history UNSUPPRESSED (its first main turn was never broadcast — cross-process producers have no cold-load fallback for connected clients); `readNewLines` gained a `maxLineBytes` test seam with an oversized-line pin, plus a wire-v3 teammate live-row pin (kind/conv/mainAgent journal truth). Backlog: consolidate the four chunked line readers' shared byte-scan core (log-stream.js still has the multibyte-tear + string-cap flaws), workflow-subsystem whole-file journal reads, kind fallback 'sub' vs 'misc' alignment.
- Team-review findings folded in: an I/O error on an EXISTING journal now defaults to KEEP (only a truly main-less readable journal — or a missing one — discards; a transient lock must never hide a real session); `STATS_VERSION` bumped 10→11 so the discard check sits AFTER the stats worker's incremental cache-reuse branch (v11 caches are written exclusively by post-discard code — probe units can't resurface, and cache hits skip the journal scan entirely); the live feed's dead `cursor.pending` string state (superseded by the chunked reader's Buffer carry) removed.

### Fix: chat (对话) did not render mainAgent turns live under Wire v3

- **Live conversation rendering restored.** Since Wire v3 went default-on (b420b8f), the live metadata rows (`v2_requests_delta`) omitted the `conv`/`evt` fields that the cold rows carry — the client assembler's `buildEntry` is `if (row.conv)`-gated, so every live-assembled entry came back with EMPTY messages. Symptom: the streaming typewriter worked, then at stream end the completed (empty) entry atomically cleared the streaming overlay and merged nothing — the turn vanished from the Chat tab until a page refresh (cold rows carry `conv`, so reload always worked). The v3 wire suppresses the legacy full-entry broadcast, so there was no fallback channel.
- Fix: the synthesizer item now carries journal-truth `conv`/`evt`/`kind` (adapter `_emit`), and live-feed `_rowFrom` mirrors the cold fold row: `conv`, `evt`, journal-truth `kind` (heartbeat/countTokens were mis-reported as `sub` live), and kind-derived `mainAgent` (`kind==='main' && !leader`) instead of body re-derivation — the latter mattered because a countTokens probe wears the full main-agent body shape and, once `conv` made its messages non-empty, would have been merged into the chat live-only. Side fixes for free: live entries now get `_isCheckpoint` on snapshot events (post-/clear boundaries were previously missed live), and the cacheLoss anchor no longer tracks countTokens as a main turn.
- Team-review finding folded in: the cold Pass B (`attachBodyFields`) also re-derived `mainAgent` from the blob-backfilled body — with the live side fixed, a main-shaped countTokens would have re-polluted the chat on reload. Cold now uses the same kind-derived value (`item.isMain`), keeping live and cold rows in agreement (and the cold cacheLoss anchor off countTokens).
- Coverage: the live-feed suite previously never ran in wireV3 mode at all. New tests run the feed with `wireV3: true`, replay its emitted `v3_conv`/`v3_resp`/`v2_requests_delta` frames through the REAL client assembler and assert non-empty message parity with cold reconstruction, field-level live/cold row parity, and countTokens `mainAgent:false` pins on BOTH the live row and the default cold Pass B (with a realistic >5-tool main body that genuinely trips the outlawed re-derivation).

### Fix: startup crash-loop on oversized session files (issue #129)

- **`ERR_STRING_TOO_LONG` no longer crashes the server.** Migrating a very large v1 log can produce a session file (conv epoch / journal / responses.jsonl) past Node's ~512MiB string cap; the whole-file `readFileSync(path, 'utf-8')` in the v2 read path then threw on every startup scan (`readJsonlTolerant` → `readSession` → `scanV2Descriptors`), killing the stats worker AND crash-looping the main process on restart (reported on Windows / Node 24, but platform-independent).
- New `server/lib/v2/jsonl-read.js` `iterateJsonlLines`: chunked reads with byte-level `\n` splitting (multi-byte UTF-8 across chunk boundaries is never torn), one line at a time ever becomes a string. A single line at the string cap is skipped with a `reportSwallowed` notice instead of throwing (spec §14 tolerance). All session JSONL readers now ride it: `readJsonlTolerant` (replay/adapter/meta-rows/stats-worker/user-prompt consumers), `readResponsesRaw`, the wire-v3 native cold read (whose full-file reads previously *silently dropped* oversized conv/responses files), and the writer's `_maxSeqIn` seq seeding (which previously would silently reset to seq 0 on an unreadable giant journal — a fold-corruption hazard).
- **Per-session containment**: any residual read error degrades that one session to "not rendered" (`iterateSessionItems` catches `readSession` throws; the stats worker skips the broken session and keeps counting the rest) — one bad session can no longer take down the scan, the worker, or the server.
- Team-review finding folded in: the live feed's own cursor reader (`readNewLines`) was a second copy of the same crash class — its first attach seeds from offset 0 with one whole-file decode, and the boot path attaches recently-active sessions, so an oversized journal would still have crash-looped startup. It now reads in bounded chunks with byte-level newline splitting (partial tail carried as Buffer fragments on the cursor; an oversized single line is skipped with a report).
- Known limit (backlog): a session whose parsed content itself exceeds the process heap can still OOM — windowed replay for pathological single sessions remains future work.

### v2 store: full request-body fidelity (`params` on the journal req line)

- **Network detail view no longer loses request properties under the v2 store.** The v1→v2 storage upgrade decomposed the request body into dedicated stores (messages → conversation events, system/tools → blobs) and silently dropped every other top-level body field — `max_tokens`, `temperature`, `top_p`, `stop_sequences`, `tool_choice`, `thinking`, `output_config`, `stream`, extra `metadata` keys, etc. — while headers (cookies included) survived intact. The writer now inlines those residual fields whole on the journal req line as `params` (the same pattern that kept headers alive), and the adapter spreads them back into the rebuilt v1-shape body. `response.statusText` (captured by the interceptor since v1, dropped by the v2 store) is likewise persisted on the responses line and restored. Applies to live recording AND the v1→v2 offline converter (same writer path), so migrating old v1 logs preserves everything; DetailPanel needs no frontend change (wire-v3 detail rides `/api/v2-entry` → the same adapter).
- Additive + backward-compatible: old journal lines without `params` reconstruct exactly as before (no `WIRE_FORMAT_VERSION` bump — existing sessions stay readable, but sessions recorded/converted before this change cannot be backfilled retroactively). `body.metadata.user_id` still always comes from `meta.userIdRaw` (client session-boundary equality; `-c` adopted folders mix real user_ids), with other `params.metadata` keys merged in.
- Declared behavior change (V1 parity restored, not a regression): quota-probe requests (`max_tokens: 1`, single `'quota'` message) re-classify from SubAgent to Count:Quota in the request list, because `isQuotaCheck` can see `body.max_tokens` again.

### Wire v3 (dark-launched behind CCV_WIRE_V3)

- **V3.S1 — on-demand single-entry endpoint `GET /api/v2-entry?file=v2:<project>/<session>&seq=N[&sid=<uuid>]`**: rebuilds one full v1-shape entry (blob-backfilled, plus `prevMain` — the preceding mainAgent entry the detail view's Body Diff/Context tab needs) from the v2 store on demand. Mid-session main deltas are promoted to full replayed state via a new per-member checkpoint mode in the window materializer (client-equivalent to what reconstruction produces on the legacy channel). Accepts both the session dir basename and the bare session UUID (resolved server-side; rename/`-c`-adoption races answer 404 and the client surfaces an error with a Retry action). Response is brotli-compressed under the axis-B negotiation. Registered unconditionally — inert until the flag lands with V3.S3.

- **V3.S2 — request-list metadata rows channel**: with `CCV_WIRE_V3=1`, `/events` additionally emits a `v2_requests` frame (journal-fold rows: seq/timestamp/url/status/duration/usage/model/typeTag/cacheLoss, ~1.3KB each vs full entries) before `load_end`, and the live feed broadcasts one `v2_requests_delta` row per emitted item (with a correction re-send when the next request changes the previous row's Preflight/Plan classification). `typeTag` is computed server-side with the SAME `classifyRequest` the client uses (the `requestType→contentFilter→teammateDetector` chain now carries explicit `.js` extensions so Node can import it — single source, no fork). Three deliberate, test-pinned divergences from the legacy list, all more correct: row membership is the journal fold (a superset including conv-gapped crash-orphans; their detail fetch 404s gracefully), `mainAgent` is kind-derived (same semantics the mainAgentRing pinned), and cacheLoss's `ttl` reason actually fires (the client computed the gap as string-minus-string NaN). Flag read once at startup into `deps.wireV3` and broadcast to clients via `server_config.wireV3`.

- **V3.S3 — flagged frontend: request list from rows + on-demand detail**: when the server announces `wireV3` (via `server_config`), the request list renders from metadata rows (one `_listSource()` seam feeds desktop and mobile; selection-coupled call sites all go through it), cache-loss dots read the server-computed row field, and selecting a row fetches the full entry + its previous mainAgent from `/api/v2-entry` (loading/error/retry states, in-flight abort on rapid switching, 404 surfaces an error with a Retry action on rename races). The IndexedDB entry cache gains a `protocolVersion` record tag instead of a DB_VERSION bump — a bump would wipe every user's cache at upgrade time regardless of the flag, breaking the dark launch. Flag off: byte-for-byte today's behavior.

- **V3.S4/S5 — native chat wire + client assembler (flagged)**: with `CCV_WIRE_V3=1` and a v2 source, the legacy full-entry stream is REPLACED end-to-end — cold loads send raw conv lines (from the last snapshot at-or-before the window start) + responses lines for the window members; the live feed forwards each raw conv/responses line as it lands and suppresses the full-entry broadcast (kv-cache/context side events unchanged). The client's new `v3Assembler` replays these into v1-shape entries (full accumulated messages by shared reference, no tools/system) and feeds the EXISTING ingest pipeline — merge guards, ChatView, team modal, and tool-result maps keep their exact semantics, verified by an oracle test asserting field-level parity between assembled entries and the legacy client-reconstructed stream. Deep consumers (ChatView/AppHeader/Mobile) read the assembled `state.requests` while the list keeps rendering metadata rows. This replaces the originally-designed excerpt frames + parallel chat pipeline (consumer census showed near-full fidelity would be required anyway).

- **V3.S6 — Wire v3 is now the DEFAULT** (`CCV_WIRE_V3=0` is the escape hatch back to the legacy full-entry wire, kept for one release cycle). New spec: `docs/refactor/WIRE_FORMAT_V3.md`. Measured on a real 68MB/3830-request session (tail-1000 cold load): plaintext 176.8MB → 42.5MB (÷4.2 — the remote plain-http path browsers can't brotli on), client JSON parse ÷4.2, live channel per-turn now delta-sized instead of re-broadcasting the full history twice per turn (was 3.7GB/client/session). Under brotli both wires converge near the same entropy floor, so localhost byte totals are similar by design. Retained surfaces: `/api/local-log` (log viewer + IM modal), downloads, `ccv verify`, v1 legacy files — all keep v1-shape output; `entry-slim` stays (idle on the v3 path) since the assembler architecture keeps entries client-side.

- **Loading UX for the v3 wire**: the full-screen loading mask is GONE. Metadata rows arrive in the very first frame, so the request list and on-demand detail are interactive immediately; the chat area shows its own inline Spin (the placeholder ChatView already had) plus a real byte meter — `load_start` carries the exact total of the upcoming v3 frame bytes (payloads are pre-built server-side) and the client renders `received/total MB (n%)` as frames stream in. The legacy wire / v1 files keep the count-up text in the same inline spot.
- **Team code review (6 perspectives) — P0/P1/P2 findings fixed**: `src/utils/` added to the npm `files` array (the server now imports the shared `classifyRequest` chain from there — a published package would have crashed on boot; CI cannot catch this); v3 client state (rows/assembler/live-dedup) now resets on EVERY baseline reset (workspace switch, full_reload, fresh cold frame) — previously a workspace switch left the old project's rows in the list with 404 details, and reconnecting tabs grew memory unboundedly; live v3 frames arriving during the chunked cold assembly are buffered and replayed after it (a live delta could advance the shared channel pointer mid-assembly and corrupt cold entries); incremental reconnects (`?since=`) now send a since-scoped delta window instead of re-transmitting the whole session (the mobile reconnect regression); the legacy/escape-hatch cold load shows a loading state instead of flashing the onboarding guide; `readV2NativeCold` yields to the event loop and the whole v3 cold read is single-flighted per window (reconnect storms coalesce); cold kv/context fallback depth restored to 3 mains (legacy scan-ring parity); `server_config` carries a build stamp and stale tabs self-reload across server upgrades; teammate sessions: fixed a crash in the v3 cold read (`findTeammateSessionDirs` items are `{dir}` objects) and rows now carry the v1 `teammate` contract (agentName string) — both caught by the new teammate fixture tests; `handleToggleViewMode` routed through the list-source seam; classification catches report via `reportSwallowed`; dead loading-overlay CSS removed.

- **Main-thread freeze during v3 cold load fixed** (the "silent loading" symptom): native frames are now split at ~512KB — a multi-MB single SSE event forced one giant synchronous `JSON.parse` that blocked paint and rAF, so neither the spinner nor the meter could render; small frames are macrotask boundaries the browser paints between. The client's window assembly is likewise chunked with main-thread yields (live entries arriving during the async window are gated into the existing pipeline buffer, drained at commit).

### Wire compression (server→client transport)

- **SSE and streaming JSON responses are now brotli-compressed** when the client offers `Accept-Encoding: br` (every modern browser does): `/events`, `/api/local-log` (per-event flush — frames still arrive immediately) and `/api/requests` (whole-stream). Measured on a real 68MB/3830-request session: cold load 168.5MB → 8.1MB (20.8x), live channel 3.7GB → 46MB (80x) per client. Downloads and static assets are intentionally unchanged.
- Implementation: new `server/lib/wire-compress.js` is the single encoding seam (brotli q9, 16MB window, flush coalesced per macrotask; whole-stream responses like `/api/requests` skip per-event flush for a better ratio); ALL SSE writes — including log-watcher broadcasts, workspace reload, and the update badge — route through its `sseWrite` so no plaintext byte can leak into a compressed stream. Backpressure watches whichever stream applies the pressure (the encoder's input buffer on compressed paths, the socket otherwise — `awaitWireDrain`), `br;q=0` is honored as a refusal, `Vary: Accept-Encoding` is emitted on both negotiation outcomes, and the per-connection encoder is destroyed on close and on dead-client eviction.
- Negotiation is **br|identity only** (no gzip tier: its 32KB window cannot dedup the repeated multi-KB tools/system blocks — measured 1.8-3x vs brotli's 20-80x). Clients that do not offer `br` (curl, tests) get byte-identical plaintext, unchanged from before.
- Escape hatches: `CCV_WIRE_COMPRESSION=off` disables negotiation; `CCV_BROTLI_QUALITY=<1-11>` overrides the quality (default 9).

> 1.7.0 is a major release. Its core is a **breaking change of the log storage: the v1 single-file JSONL is replaced end-to-end by the v2 per-session folder format**. Entries below are grouped by theme; per-commit detail lives in git history.

### Core breaking upgrade: log storage v1 → v2 (Wire Format v2)

- **What it is**: every session now lives in its own folder `sessions/<yyyymmddhhmmss>_<uuid>/` (journal metadata lines + incremental conversation events + responses + content-addressed blobs), replacing the single per-project `.jsonl` file. v2 is the ONLY write format; every v1 write path is retired.
- **Why it pays off**:
  - **Size**: content-addressed dedup of repeated tools/system payloads + incremental conversation events shrink a migrated archive by ~80% in real-data runs.
  - **Memory/stability**: reads are memory-bounded end-to-end (two-pass windowed synthesis + streaming) — loading a big session drops the server heap from ~1.5GB to ~0.2GB, eliminating the OOM crashes.
  - **Per-session capabilities**: soft-delete (sessions move to a recycle folder, restorable — nothing is ever physically unlinked), per-session migration verify (a bad session is quarantined into `sessions-quarantine/` instead of sinking the whole batch), lossless per-session ZIP download/upload, and timestamp-prefixed folder names that sort chronologically right in the file system.
  - **Liveness**: the live channel pushes incremental journal/conversation appends; cold load falls back to the newest renderable session, so startup/refresh no longer shows a blank panel.
- **How to upgrade**: on the first launch after upgrading, a migration prompt appears whenever the project still has unmigrated v1 logs — click "Migrate now". You can also trigger it from Log Management → "View legacy (v1) logs", or via the CLI: `ccv convert <project>` / `ccv convert --all`. Conversion and verification show live progress; the task is resident server-side and resumes after interruption. **v1 files are never deleted automatically** — they stay on disk after migration, so the run can always be repeated. A `-c` continuation whose earlier half still lives in v1 re-prompts for migration.
- **Removed together with the storage switch (also breaking)**: the multi-instance concept (`--pid`/`CCV_INSTANCE_ID`), the Merge Logs / Archive Logs features (including `.jsonl.zip` read support), the "only show current session" preference (now the only live-view mode), and the three experimental v2 switches in the logs modal. Session size is now the recursive folder size (the old journal-only figure undercounted ~12x).

### Migration experience

- One-click v1→v2 migration with three entry points — logs-modal button, startup prompt, `ccv convert` CLI — resumable across restarts.
- Golden verify is per-session and non-blocking (one bad session no longer aborts the batch); the verify phase shows live progress "verifying data (x/n) · m entries scanned…" in all 18 languages.
- Logs modal gains a v2/v1 dual view: opens on the v2 session list; while legacy v1 files remain on disk, a "View legacy (v1) logs" link offers list/view/download/migrate/soft-delete.

### Fixes and improvements

- `ccv -c` no longer mints a blank new session: a continuation launch adopts the previous main session's folder (Claude CLI 2.1.210 hands a fresh session_id on every -c); `--fork-session` and explicit `-r` intentionally keep their own session.
- Cold-load activation gate (requires a COMPLETED main turn) + fallback picker excluding the in-flight current session remove the residual startup/refresh blank flash; restart-continuation epoch regression and live event-ordering false alarms fixed.
- Log-list overview is now the session's full user-prompt set, statically cached per session (`prompts.jsonl` side file, including the suggestion-probe replace-tail case).
- IM status chips poll only while the platform is configured: a never-configured platform sends one probe then goes silent (fixes the constant 4-platforms × 5s request stream on fresh installs); transient probe failures keep polling (self-heal); in-app config changes re-arm via an event.
- README refreshed in all languages; `docs/WIRE_FORMAT.md` marked superseded by the v2 spec.

## 1.6.301 ~ 1.6.348 Version Summary

> Condensed summary of versions 1.6.301 ~ 1.6.348 (2026-06-06 ~ 2026-07-13). Full per-version detail lives in git history.

### 1.6.345 ~ 1.6.348 (2026-07-11 ~ 07-13) — system-prompt injection hardening, IM stability

- **Model-entry injection matches the ACTIVE configuration** (`spawn-model-resolver.js`) instead of past usage; tiered boot fallback + four guard layers so no system-prompt-pipeline failure can crash or block a spawn; `${...}` template variables actually rendered at spawn; skipped-injection no longer logs a false diagnostic.
- **Test-isolation data barriers L1c/L1d** in findcc.js: under a test context an explicit `CCV_LOG_DIR`/`CLAUDE_CONFIG_DIR` is honored only when it points at a safe location — unit tests can no longer touch real user data.
- **IM**: conversation-record drawer gains an inline Start button for dead workers (+ six-role review hardening); bridge status no longer shows a stale "Connected" after network loss.
- Chat: MainAgent identity no longer flashes to the generic avatar at a session boundary with carried-over history; mid-conversation system rows relabeled "Append System Prompt" (18 locales); concept docs added for Artifact/DesignSync/RemoteTrigger; search-highlight recolored to the inline-code scheme.

### 1.6.341 ~ 1.6.344 (2026-07-08 ~ 07-10) — search/replace across files, Edit System Prompt maturation, CLI 2.1.201 wire shapes

- **Search across files** (VS Code-style activity-bar view) and **Replace across files** with inline before/after previews; the replace batch yields to the event loop every 64 files; multi-role review hardening.
- **Edit System Prompt**: moved into the hamburger menu, shared blurred mask, dictionary presets wired in (builder relocated to `server/lib/create_system_prompt.js`), a fifth kimi-k2.7-code global preset, per-model preset differentiation, parameter-docs popup localized into all 18 locales.
- Adapted to Claude Code CLI 2.1.201 wire shapes (`mid-conversation-system` beta) that broke post-plan-approval rendering; AgentTeam/UltraPlan enabled by default at launch; `readClaudeProjectModel` normalizes cwd (realpath/symlink/trailing-slash) before matching `~/.claude.json`.

### 1.6.336 ~ 1.6.340 (2026-07-04 ~ 07-06) — teammate avatars, ChatView decomposition, error-reporting convention

- **All 17 teammate role avatars redesigned** as colored historical-figure bust portraits with one-shot draw-in animation (+ a Marvel alternate set); animation loads only for recent rows on refresh.
- **Swallowed-catch reporting convention established** (`reportSwallowed(tag, err)`, greppable `[ccv:<tag>]`, per-tag dedup cap); all 15 `!important` declarations removed from FileContentView; 12+ hardcoded UI strings localized (18 locales); four phantom devDependencies declared.
- ChatView decomposition first tranche (4,144 → 3,699 lines, behavior-preserving, unit-tested) + the crash it briefly introduced fixed; log-rotation no longer loses teammates from the Conversation view; identity fallbacks self-heal after refresh; AskUserQuestion eternal-empty and hollow-popup cases fixed; UltraPlan rainbow shimmer on toolbar/chat-input buttons; unified `--font-mono`/`--font-ui` app-wide.

### 1.6.331 ~ 1.6.335 (2026-07-02 ~ 07-04) — model-specific system prompts, fast/CLI test tiers, session anchoring

- **Model-specific System Prompts**: tabbed Edit System Prompt modal, per-model `<NAME>_SYSTEM.md`/`<NAME>_APPEND_SYSTEM.md` in global + workspace scopes with precedence, `GET/POST /api/expert/model-prompts`; six hamburger feature modals get the blurred overlay mask.
- **Test tiers**: default `npm run test` becomes the fast in-process unit tier (~20-38s, was ~198s); 24 CLI/server-integration files gated behind `CCV_TEST_CLI=1`; L7 guard blocks real claude-binary discovery under tests.
- "Only current session" anchoring fixed (newest-activity pin, shared `isSessionBoundary` predicate across batch and live, no stale upper bound); AskUserQuestion streaming-assembly blank popup fixed; animated proxy-pipeline SVG embedded in all READMEs.

### 1.6.318 ~ 1.6.330 (2026-06-18 ~ 06-30) — IM deep work (AI cards, skills, personas), system-text editing debut, multi-instance isolation, terminal UX

- **IM AI-card token streaming** on DingTalk (flowStatus labels), Feishu (CardKit) and WeCom, behind an opt-in `aiCard` switch; built-in `manage-ccv-projects` skill injected per worker; persona preset per UI language (`server/imPreset/<lang>.md`); persona file moved from `CLAUDE.md` to `CC_APPEND_SYSTEM.md` injected via `--append-system-prompt-file` (harder to bypass, auto-migrated).
- **System-text editing debut** (Expert settings): write the workspace's `CC_SYSTEM.md` (override) / `CC_APPEND_SYSTEM.md` (append), auto-injected as claude flags at launch; later widened with markdown preview.
- **Multi-instance isolation** (`--pid`, per-instance logs/session pin/instance registry — later removed wholesale in 1.7.0) and per-project preference forks for shared-server (LAN) use.
- Relative-path dist build (one artifact serves root and `CCV_BASE_PATH` sub-path reverse proxies); terminal Ctrl+C/V copy-paste on Win/Linux; in-band reset preserves scrollback; `cc_is_subagent` main-agent exclusion; skill permanent-delete + duplicate badges; Context tab tools-diff highlighting; multi-source IP geo fallback; scrollback restored via `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1`; teammate thinking no longer leaks into the main live overlay.

### 1.6.301 ~ 1.6.317 (2026-06-06 ~ 06-18) — Windows root-cause batch, terminal-garble eradication, Workflow visualization, context-bar alignment

- **Windows batch**: startup error 193 (.exe-only resolution), ConPTY output-flood coalescer (~1.9MB/s cap, DEC 2026-balanced), /plugins permanent page freeze root-caused to catastrophic regex backtracking (rewritten as a linear line parser), Ctrl+C three-layer exit defense, CJK IME offset, CI pinned/upgraded around the VS2026 image roll.
- **Terminal garble eradicated** in three passes: anchor-scan safe slicing (`ansi-safe-slice.js`) shared by all three write paths, batch-boundary carry of half sequences, in-band reset replacing `terminal.reset()`, truncation-snapshot realign — plus an end-to-end pipeline oracle test (nine scenarios, zero-fragment invariant); WebGL renderer re-enabled on macOS desktop behind a longtask capability gate.
- **Workflow/UltraCode visualization suite**: inline chat panel (phases + per-agent rows), list/Gantt timeline toggle, always-on live HUD above the input, activity-bar Workflow area, read-only `/api/workflow-journal`, phase column parsed from script `meta.phases`.
- Context bar aligned with Claude Code `/context` raw-occupancy math (dropped the ÷0.835 mapping) and recognizes fable-5 (1M window); Context tab raw-JSON view; four-pointed-star quick-settings menus (permission/plan auto-approve, AgentTeam); sticky-bottom scroll opt-out during streaming; `_seq`/`_seqEpoch` four-layer defense against duplicated mainAgent renders; IM record popup updates live via fs.watch; image-upload in-flight guard; usage pill no longer stuck off; base-path sub-path routing fixed.

## 1.6.251 ~ 1.6.300 版本汇总 (1.6.251 ~ 1.6.300 Version Summary)

> 以下为 1.6.251 ~ 1.6.300 所有版本的功能/修复摘要，详细变更记录已归档至 git 历史。
> Below is a condensed summary of versions 1.6.251 ~ 1.6.300. Full per-version detail lives in git history.

### 1.6.296 ~ 1.6.300 (2026-06-05 ~ 2026-06-06) — Windows 性能根治批、测试覆盖率 72%→96%、测试隔离守卫体系、移动端尾部优先加载

- **Windows 性能根治批**（1.6.296）：interceptor 热路径 appendFileSync 改异步写入队列（消除每请求 50-300ms 事件循环阻塞）；Atomics.wait 阻塞锁改异步文件锁；UV_THREADPOOL_SIZE=16；日志监听 watchFile 500ms 轮询迁移 fs.watch 事件驱动（同目录共享 watcher + 80ms 防抖 + 5s 安全网）；日志读取路径全面 fs.promises 异步化；JSONL 分割阈值 300MB→150MB；CCV_SYNC_WRITES=1 回退开关
- **测试覆盖率 72%→96%**（1.6.299）：新增/补强约 100 个测试文件（server 路由 / interceptor / sdk-manager / cli / WS/PTY / src/utils 全量）；test/_shims ESM loader 让 node:test 直接导入 Vite 风格前端模块；根治并行测试 flake（跨进程端口窗隔离、固定 sleep 改条件轮询）；test 脚本统一 --test-timeout=120000 + --test-force-exit
- **测试隔离守卫体系**（1.6.300）：findcc.js LOG_DIR/configDir 双铁闸（测试态强制进程私有临时目录）、测试态拒绝真实 spawn IM worker / registry 请求，单测从机制上无法触碰真实 ~/.claude 与外网；新增静态扫描守卫（env 隔离 / spawn 注入 / fetch 还原纪律）；24 个测试文件端口隔离改造；50+ branch-*.test.js 定向补强，全量 6402 测试 0 失败
- **启动期配置备份**（1.6.300）：preferences/profile/workspaces 每次启动自动备份到数据目录外（滚动保留 10 份）
- **移动端历史日志尾部优先加载**（1.6.298）：服务端 readTailEntries() 仅读文件末尾 2-8MB 跳过全文件扫描，旧条目按需分页
- **终端渲染稳定性**（1.6.298）：PTY 输出批次启用 DEC 2026 同步渲染消除中间帧闪烁；WebGL longtask 自动降级 DOM 渲染器（30s 内 3 次 >200ms，7 天后重试）
- **Windows 冷启动 Chrome tab 崩溃修复**（1.6.298-299）：桌面端首屏 SSE 1000→400 条 + idle 超时 2s→5s + requestIdleCallback 延迟连接 + 重连指数退避（2s→32s）+ ?since= 增量重连

### 1.6.293 ~ 1.6.294 (2026-06-02 ~ 2026-06-03) — IM 多平台独立 worker 体系、Windows 桌面版体验批、长任务页面卡死根治、Plan 自动审批

- **IM 接入重构为「每平台一个独立常驻 ccv worker 进程」**（1.6.293）：工作目录 ~/.claude/cc-viewer/IM_<id>/、绑 127.0.0.1、skip-permissions 全自动运行，主 ccv 不再注入当前会话（消除排队/上下文污染）；reconcile 自动拉起、im.lock 防多处接入、PreToolUse 在 bypass 前硬拦截危险操作；端口段 7050 起与主池不重叠
- **IM 多平台桥接**（1.6.293）：钉钉桥接重构为通用编排核心 im-bridge-core + 平台适配器，新增飞书/Lark（长连接）、企业微信（智能机器人）、Discord（Gateway）三平台；描述符驱动设置面板
- **IM 体验完善**（1.6.294-296）：即时确认（飞书/Discord 可更新卡片）、排队位置告知、turn_end 去抖 10s→200ms + Stop hook/idle 轮询双保险；对话记录按发送者显示真实姓名+头像；每 IM 独立 CLAUDE.md「模型性格定义」编辑与 SKILL 管理；配置失焦自动保存 + 启动/停止按钮；连接状态徽标以真实进程状态为准
- **Windows 桌面版体验批**（1.6.294）：自定义标题栏（logo/菜单/tabs 合一行，titleBarOverlay 保留原生按钮与 Snap Layouts）；启动白屏修复、窗口状态持久化、右键菜单补齐、AppUserModelId 对齐；主进程防阻塞加固（diag 日志异步队列、打包版 console 静默、审批级联去抖）；child_process 全量 windowsHide
- **Web 桌面端长任务页面卡死根治**（1.6.294）：桌面端复用移动端渲染窗口裁剪（默认只渲染最近 400 条，更早按需展开）——原先全量渲染 DOM 致 reconcile/layout 随条目数线性增长打满主线程；SSE backpressure 容忍 5s→30s 消除误判剔除→重连重放风暴
- **ConPTY 输出洪泛防护**（1.6.294）：前端写队列积压超 2MB 丢最旧并提示；服务端按 ws.bufferedAmount 停发 + data-resync 快照对齐 + 60s 死连接判定
- **「Plan 自动审批」首发**（1.6.294）：偏好新增下拉（关/3s/5s/10s/立即），CLI(PTY) 模式下计划倒计时自动批准、可取消转手动；原「自动审批」更名「权限自动审批」
- **UI 杂项**（1.6.293）：汉堡菜单「钉住」生成常驻快捷方式；主题切换简化为太阳/月亮图标按钮；用户 Prompt 导航加时间列与 Session 分隔线；「仅展示当前会话」偏好；源码裸控制字节转义 + pretest 守卫；Electron iPad 设备预览模式（500px 收窄 + header 控件迁原生 tab bar）

### 1.6.283 ~ 1.6.288 (2026-05-29 ~ 2026-06-01) — 显示缩放体系演进、套餐用量 pill、SDK 停止语义、流式性能

- **「显示大小」三步演进**：CSS zoom 预设选择器 50%-200% + Cmd/Ctrl +/- 快捷键（1.6.285）→ 根容器高度链修复留缝（1.6.287）→ 弃用 CSS zoom 改 Electron 原生 webFrame.setZoomFactor、纯浏览器交还原生缩放（1.6.288，规避 Chromium 128 CSS zoom 坐标空间分裂）
- **套餐用量 pill**（1.6.283）：footer 新增 Claude 订阅（OAuth）5 小时/周窗口使用率展示，数据取自 anthropic-ratelimit-unified-* 响应头，纯前端实现；hover 详情血条化；低调灰收敛配色
- **代理转发两项根治**（1.6.283）：Node 26 起 global dispatcher 不再共享——EnvHttpProxyAgent 显式作为 fetch dispatcher 传入；上游强制 accept-encoding: identity 根治网关剥 content-encoding 头致 CLI 收到压缩字节报 malformed response
- **SDK 停止语义修复**（1.6.286）：「停止」真正 halt 在途待发（清服务端 _messageQueue + 客户端 _pendingFlushQueue）；停止按钮按模式分流（SDK close query 保会话 / PTY focus-in 再 ESC 修失焦吞 ESC）；点击乐观即时切非运行态
- **流式吸底帧率节流**（1.6.286）：StickyBottomController 平滑追随按 33ms（~30fps）门控与显示器刷新率解耦，流式期 layout/paint 负载降 ~4×；移动端 Virtuoso followOutput smooth→auto 消除每帧平滑滚动动画（1.6.283）
- **UltraPlan 专家体系**（1.6.283）：「管理专家」弹窗统一管理内置+自定义（显隐开关/拖拽排序/落 preferences）；「预设专家」ultraAgents/*.json 随包发布 + 编辑器「载入模版」；title/description JSON 协议层内联本地化
- **杂项**：同请求多 thinking 块合并单折叠框（1.6.284）；LSP/Workflow 概念帮助文档 18 语言（1.6.283）；用户消息裸路径上传图片渲染（1.6.283）；opus-4 家族/mythons 1M 上下文判定 + 血条自适应纠偏（200K 判定但输入越窗自动升 1M）（1.6.282）；IM 弹窗 Chrome tab 风格（1.6.282）；默认登录密码规则简化 AB1234 形态（1.6.282）

### 1.6.274 ~ 1.6.281 (2026-05-24 ~ 2026-05-29) — 密码登录认证、钉钉桥接首发、server.js 路由拆分、components 目录重组、终端刷新演进

- **密码登录认证体系**（1.6.276）：远程未授权访问弹密码页（Set-Cookie SameSite=Strict），本机永远免密 admin；全局 + 项目级覆盖两层持久化（base64 混淆、0600、/api/preferences 剥离）；CLI --usePassword 启动即开启；鉴权收敛纯函数 decideAuth() HTTP/WS 共用（补上 WS 缺失鉴权）；登录限流 60s/20 次
- **钉钉 Stream 双向桥接首发**（1.6.277）：仅填 AppKey/AppSecret 无需公网；消息注入会话 + turn_end 读 transcript 回干净 markdown（分块+令牌桶限流）；/stop 中断、ack+LRU 去重、忙时排队、staffId 白名单、审计日志；多角色 review 修复批（状态脱敏、CR 消毒、队列封顶、语言跟随 UI 配置）
- **server.js 路由拆分**（1.6.275）：5467→1791 行，84 路由 if-chain 按功能域拆 14 个 server/routes/* 模块 + 有序首匹配 dispatcher，deps 单例注入，纯搬移零行为变更
- **components 目录重组**（1.6.274）：扁平目录按功能域分 10 个子目录（chat/terminal/git/files/viewers/approval/settings/mobile/dashboard/common）；AppHeader.module.css 1507 行按归属拆分；五个对话展示偏好单一真相源收口 SettingsContext；askFlowController 从 ChatView 抽离（4777→3990 行）
- **终端「刷新」按钮三步演进**：高度抖动驱动 xterm 重建（1.6.277）→ 连击逐级加强 L1/L2/L3 + 60s 后台预防性触发（1.6.280）→ 改 xterm 官方 escape hatch（clearTextureAtlas/fit/WebglAddon reload，保 cols/rows/滚动位置）（1.6.281）
- **审批档位简化 +「免审批」**（1.6.278）：删 15/20/30/60s 保留 3/5/10；新增免审批（AUTO_APPROVE_INSTANT=-1）在请求到达处直接放行（hook 回 allow / pty 直选允许），含 prompt 签名时窗去重与 ws 断连回落
- **本机明文查看凭据**（1.6.278）：127.0.0.1 admin 可查看代理 API Key / 钉钉 AppSecret 明文，远程仍脱敏；IM 来源消息显示平台图标（⟦im:dingtalk⟧ 标记）
- **UltraPlan 自定义专家编辑器**（1.6.279-280）：双栏布局（左使用文档右表单）、预填 system-reminder 外壳骨架、左栏可折叠、打开编辑器不再关闭背后面板（rc-trigger capture-mousedown 守卫）
- **杂项**：Homebrew bump 改 reusable workflow 链式调用修漏 bump（1.6.279）；「new」版本徽标 SSE 补推跨刷新持久（1.6.277）；代理 content-length 剥离修模型覆盖 profile 卡死（1.6.277）；血条 Popover 内打开明细 Modal 不再消失（1.6.277）；项目中心密码管理模型（1.6.277）；per-project 别名（1.6.272）

### 1.6.251 ~ 1.6.273 (2026-05-10 ~ 2026-05-20) — ask 无超时体系、语音包、Windows 适配批、服务端收纳 server/、日志压缩归档

- **ask 体系大修**（1.6.263/270）：GUI AskUserQuestion 实质无超时与 TUI 对齐（先 60min+倒计时，后彻底无超时）；ask-store 持久化 + server 重启恢复 UI；ask-bridge 短轮询协议（POST 返 askId + GET 25s wait + 404 重建）；web 端取消 + 输入框打字打断（SDK sentinel deny / Hook cancelled 分支）；十余项 race/边界修复（first-write-wins、单 lock consume、pruneStale、晚到 ack 关 modal 等）；注入 hook 加 24h timeout 防 Claude Code 10min 强制中断
- **语音包体系**（1.6.264/268/271）：4 类生命周期事件绑定音频（plan 审批/ask/超时预警/turn 结束），内置 Pixel Buddy chiptune + 用户上传（magic bytes/Range 206/深合并 reconcile）；新增三国 sanguo 内置包（zh 新用户默认）；turn-end Stop hook + 10s trailing debounce 双保险；「审批提示音」与「语音包」合并单开关
- **服务端代码收纳 server/**（1.6.273）：根目录只留 cli.js/findcc.js + 一行 re-export shim；注入改 bare specifier（cc-viewer/interceptor.js）与物理路径解耦 + LEGACY 升级路径；stale hooks 主动 purge；--uninstall 清理 managed hooks；node-pty pnpm hoist 修复；_paths.js 集中路径常量；ask-store 跨进程锁加 PID 校验（1.6.273）
- **Windows 适配批 1/2**（1.6.257-258，Issue #84）：路径校验 + '/' 改 + sep、startsWith('/')→isAbsolute、CRLF split、保留名守卫、symlink 拒绝防 TOCTOU、renameSyncWithRetry、git restore per-file mutex、上传目录平台分支
- **日志压缩归档**（1.6.267）：.jsonl 批量压 .jsonl.zip，查看/下载/合并/统计透明支持（tmpdir 解压缓存 + Zip Slip 防护 + 启动清理）；合并上限前后端统一 400MB
- **血条 auto 校准**（1.6.273）：启动期回落 ~/.claude.json lastModelUsage 推断偏好 model，解决 haiku init ping 错显 200K；/clear lock 多条解锁兜底（1.6.267/269）
- **文件/Git 面板**（1.6.251/255/256）：GitChanges 新增「本地未推送 commit」折叠区（哨兵字符 + hex 校验防注入）；自动刷新机制重写（监听 tool_result 双阶段、覆盖 subAgent/teammate）；文件夹折叠/目录展开/scroll 位置按项目持久化；electron 35→42 消 17 个 high CVE（1.6.256）
- **对话渲染**（1.6.262/266）：web_search 结果卡片化 + 分组容器；工具结果 base64/url 图片渲染（白名单+降级）；SubAgent 末轮工具结果跨请求补偿；多 text 块 synthesis 合并 markdown
- **杂项**：sessionMerge 反向锚点对齐根治复制翻车残余 + WIRE_FORMAT.md 单一真理源（1.6.253）；doubled-history Plan C eager update 补竞态漏检（1.6.251）；zstd accept-encoding 剥离（1.6.252）；移动端三 Modal 改抽屉 + 清理 !important（1.6.261）；图片查看器触控板 pinch 灵敏度修复（1.6.260）；zsh 不 source ~/.zshrc 修复、symlink 目录展开（1.6.269）；UltraPlan modal 拖拽手柄（1.6.273）；内置 slash 命令本地化标签、雪山白主题深底用户气泡（1.6.270）；侧栏 popover 视口贴顶（1.6.254）

## 1.6.200 ~ 1.6.250 版本汇总 (1.6.200 ~ 1.6.250 Version Summary)

> 以下为 1.6.200 ~ 1.6.250 所有版本的功能/修复摘要，详细变更记录已归档至 git 历史。
> Below is a condensed summary of versions 1.6.200 ~ 1.6.250. Full per-version detail lives in git history.

### 1.6.240 ~ 1.6.250 (2026-05-05 ~ 2026-05-12) — Doubled-history 根治、Sticky Bottom 重构、Assistant 时间戳精准化、AskUserQuestion 多路复用、Mobile/iPad 全面对齐

- **Doubled-history 根治三层防御**：
  - 上游（Plan C，interceptor.js）`_lastTailFp` + `_sameLenInPlaceReplace` 强制 checkpoint，根治 in-place last-msg replace 时 delta=[]'丢失"末位换内容"信息
  - 客户端 `applyInPlaceLastMsgReplace(prevSessions, entry, ...)` helper：命中 `_inPlaceReplaceDetected:true` 信号时构造新 lastSession（前 N-1 引用复用 + 末位用新 entry 末位），applied=true 跳过 sessionMerge
  - `revert` 老 Layer 2 客户端短路（既无收益又有副作用，整段拆掉）
- **流式吸底 StickyBottomController 抽离**：~330 行独立 utility 收敛全部 sticky 状态、引用计数 lock、双 rAF 缓动、ResizeObserver、scrollTop 写入；修 4 个设计缺陷 + 2 个 P0（NaN 死循环 + Set 而非 Array 防 O(n²) 内存泄漏）；36 case 单测 + 集成测覆盖；ChatView -149 行净减
- **Assistant 时间戳精准化**：`_generatedTs` 新字段表"消息生成时刻"（保留 `_timestamp` 作 carrier ts），让 bubble 显示时间不再晚一拍；同时修双向映射 msg↔request（`resolveBubbleProducerTs` helper + tsItemMap + 蓝框 highlight 三点对齐）；slimmed-iter 漏赋补丁
- **AskUserQuestion 系列**：
  - 多并发改 Map 多路复用（pendingAskHooks Map + 50 cap + 5min/entry timer + id 寻址 ws answer），抄齐 perm-hook 形态
  - schema 校验失败渲染层红色徽章 `❌ 此提问被 CLI 拒绝` + `<details>` 展开原始 `<tool_use_error>InputValidationError…`；提交失败 toast 升级为 antd `Modal.warning` 含技术码
  - `options[].description` 可选化 + 抽 `askOptionDesc.js` helper 收 5 处内联
- **PC 端血条迁出 AppHeader**：终端开启时挂在 TerminalPanel 工具栏中段，终端关闭时挂在 ChatInputBar 底部；popover placement bottomLeft→topRight；ReactDOM.createPortal + slot ref 实现 DOM 外移 + 数据所有权留 AppHeader
- **校准下拉简化**：7 个具体型号 → `auto` / `1M` / `200K` 三档；AUTO 按 lastMainAgent 自检测（含 `1m` 子串 + `opus-4-7` 大小写不敏感）；老用户 localStorage 显式迁移
- **antd themeConfig 改 Object.freeze 常量**：消除每次 render 字面量重建导致的 useToken 全局 cache miss；Performance trace 实测 antd R 函数 5344ms→260ms (−95%)、GC 6242ms→703ms (−89%)、长任务清零，根治"长时间卡死 + 滚动掉帧"
- **Tool result 内存优化**：通用化 Read intern pool 默认覆盖所有 tool_result（Bash/Grep/MCP/Task）；raw payload `tool_result` content 也走 readResultPool 共享；实测 hitRate 97.6% / 估算回收 36-92MB raw payload 重复
- **Skill import 上传**：`/api/skills/import` 接口 + Mobile cache popover 抽屉「添加/管理」入口；前端三入口（文件夹 / .zip / SKILL.md），多层安全（Zip Slip / Symlink / Zip Bomb 双层 / Unicode NFKC / TOCTOU 修复）
- **CLAUDE.md 入口分区**：cache popover "持久记忆"上方新增 CLAUDE.md 候选清单；`/api/claude-md` 路径白名单 + sha1 id + 512KB cap + isReadAllowed fd-based read（闭 TOCTOU）
- **持久记忆 popover "刷新"按钮**：主动拉 `/api/project-memory` + `message.success/error` 反馈；seq 防 stale + 连点守卫 + workspace 切换复位
- **macOS 粘贴图片上传 403 修复**（PR #81）：darwin 平台 `/private/tmp/cc-viewer-uploads` 显式加 allowlist + mkdir 后 bumpWorkspacesVersion 刷 root 缓存
- **移动端偏好与 PC 对齐**：「仅窗口失焦时通知」/「日志设置」分组 / 18 语言语言选择器；ProcessModal kill 确认 / ProxyModal 删除确认 / PluginModal 子 modal 全部受控 Modal 替代 `Modal.confirm`
- **Modal 抽独立组件**：插件管理 / CCV 进程管理 / 代理热切换 → `{Plugin,Process,Proxy}Modal.jsx` PC+mobile 共用，AppHeader.jsx 净减 ~390 行
- **流式 spinner Claude 官方 SVG**：8 个 sprite-sheet（thinking/waiting/tickle/orbiting/writing/shimmer/entrance/exit）用 SMIL `<animate calcMode="discrete">` 逐帧滚；ImageViewer 同步支持 SMIL 动画 SVG（svgSanitize 集中 hook 防 event handler 注入）
- **AskUserQuestion 渲染层兜底**：`isInputValidationError` 标记 + 抽 `AskValidationBadge.jsx`；ask-bridge / `/api/ask-hook` 双端 normalize options[].description 缺失补 ""
- **AppHeader 入口压缩**：抽 `CachePopoverContent.jsx` + `MemoryDetailModal.jsx` 给 AppHeader 与 Mobile 共用；删 ~290 行模板代码
- **多视角 5-agent review 体系成熟**：每个非平凡改动配 3-5 reviewer（需求/防御/架构/质量/性能-安全），P0 强制采纳 + P1 选择性采纳；累计本区间触发 10+ 轮 UltraReview
- **测试覆盖**：1568 → 1739 用例累计；新增 `applyInPlaceLastMsgReplace`、`sticky-bottom-controller`、`refresh-plan-approval-cache`、`memoryLinkParser`、`skills-import`、`svg-sanitize`、`api-claude-md`、`server-ask-hook-map` 等多个独立单测文件

### 1.6.220 ~ 1.6.239 (2026-05-01 ~ 2026-05-05) — 全局审批 Modal、ExitPlanMode V2、Homebrew 分发、sessionMerge 内容感知、Scratch 终端、MdxEditor、Terminal 性能

- **Scratch 终端上线**（1.6.219-220）：多 tab + PTY 隔离 + 拖拽复序 + focus border 结构化预留；主/小 terminal 双双引入 `.terminalHost` / `.scratchHost` 包装层根治 xterm 渲染溢出
- **Electron tab 栏**：60px 圆角矩形重设计 + 多 tab 打包黑屏修复 + TerminalPanel 高度溢出根治
- **MdxEditor 体系成熟**：
  - 文件浏览器 markdown 改用 MDXEditor (GUI WYSIWYG)（1.6.213）
  - 解析失败自动降级到旧 marked + popupContainer 10px strip 修复（1.6.217）
  - light 白底 + 保存按钮高亮（1.6.214）
  - inline code 去背景 / 内边距（1.6.216）
  - 工具栏 tooltip 18 语全译（之前仅中文，~375 条新翻译；`<MDXEditor key={lang}>` 强制重挂载实现切语言即时生效）（1.6.230）
  - Ctrl+S/Cmd+S 保存快捷键（1.6.230）
- **sessionMerge 内容感知合并**（1.6.223）：根治 Plan Mode 上下文压缩窗口下 ExitPlanMode plan 内容丢失；新算法以 `newMessages[0]` 为锚点从末尾反向扫 + 多块连续 fp 等价校验（text/thinking 加固为 `length + first32 + last32`），三分支收口到单一 `findReverseAnchor` 主路径；流式热路径零分配
- **全局审批 Modal + ExitPlanMode V2**（1.6.224）：文件型 plan + LR/messages 双卡去重 + 5 视角 Code Review 后采纳 P0/P1（bell 持久重开 / plan-file LAN token / null-byte 防御 / ownPending 信息流）；适配 Claude Code 2.x ExitPlanMode V2 文件型 plan
- **卡片审批状态修复**（1.6.229）：ExitPlanMode/AskUserQuestion 答完不切状态——`_sessionItemCache` 失效仅看 msgsLen 导致 cached React Element 持有过期 prop；抽 `refreshPlanApprovalCache.js` / `refreshAskAnswerCache.js` helper 走 cloneElement zero-alloc 快路径
- **Homebrew 分发渠道**（1.6.225）：tap repo `weiesky/homebrew-cc-viewer` + 自动 `bump-homebrew.yml` workflow 开 PR；updater 检测 brew 安装自动跳过 npm 自更新；根治 nvm 用户切 Node 版本后 ccv "消失"问题
- **Assistant 消息时间戳旁显示 [X.XK] 上下文 token 总量**（1.6.222）+ UltraReview P1/P2 采纳
- **AskUserQuestion 双行选项卡片**（1.6.231）：从单行 `dot + label — desc` 重排为双行 `dot + flex-column(label, desc)`；1.8× 大图标 + preview 自适应（≤750px column-reverse）+ aria-radio role 键盘可达 + "Other" 输入框去蓝
- **iPad 全局审批 Modal 接通**（1.6.231）：Mobile.jsx 包 `<ApprovalModal>`（仅 `isPad &&` 启用），ChatView 接 `onPendingAsk` / `onPendingPtyPlan` / `ownTabId` / `projectName` 4 个之前缺失的 prop；mobile inline 卡片路径零回归
- **lastPendingPlanId 算法重写**（1.6.228）：从扫全量 messages 改为反向扫到最后一条非空 assistant message 只在该 message 内查 ExitPlanMode/AskUserQuestion；根治历史 plan/ask 永远 pending 误弹 modal 的 bug
- **LAN 移动端 403 修复 + DNS rebinding 守护**（1.6.227-228）：默认 allowlist 改 `[loopback] ∪ getAllLocalIps()`，与"手机扫码编程"核心场景兼容；CCV_ALLOWED_HOSTS 显式设时完全沿用用户值
- **QR Popover 一点就关修复**（1.6.228）：trigger `['hover','focus']` → `['click']` + 受控 open state + 内部 stopPropagation，移动端 tap 扫码稳定可用
- **单 ws 合并方案 D**（1.6.226-227）：两条 `/ws/terminal` 长连接合并为单条；`input-sequential-done` 跨发送方 race 修复；ask 提交回归（B' ChatView 重新接收 `data` 类型）修复
- **偏好开关 + IPC**（1.6.226）：偏好面板 3 个 Switch 点击无响应修复；「仅窗口失焦时通知」偏好接通 electron 通知逻辑（原 P2 未实现项）
- **统一文件访问策略**（1.6.227）：放开项目外文件读取 + DNS rebinding 守护双件
- **Terminal 写缓冲 O(n²) 修复**（1.6.232）：抽 `terminalWriteQueue.js`（string[] queue + offset 指针 + 周期压缩）替代原 `slice(CHUNK_SIZE)`；UTF-16 surrogate pair 边界回退 + try/catch 回滚 + drain dispose；trace 实测 `_flushWrite` 794ms→<100ms、主线程 idle 从 0.5%→16%
- **cssVar 回退**（1.6.232）：实测对比 trace 显示 antd cssVar:true 是性能**负优化**——cssinjs +170%、flattenToken +1426%、GC +56%、dropped frames +64%；getter 注释明确警告未来不要再开
- **热路径 Tooltip 原生化**（1.6.232）：3 处高频列表（TeamSessionPanel gantt 钻石 / RequestList cache-loss dot）从 antd Tooltip 改原生 `<span title="...">`；冷路径保留
- **持久记忆 popover**（1.6.232）：解析 `~/.claude/projects/<encoded>/memory/MEMORY.md` 入口 + 链接打开明细；`/api/project-memory` 路径白名单 + 512KB cap + 跨 scheme 严格白名单（仅 `#anchor` + 单段 `.md` basename）
- **header 血条 popover 抽组件 + 三端接通**（1.6.233）：抽 `CachePopoverContent.jsx`；iPad 走 click trigger Popover、手机走 `mobileCachePanelOverlay` CSS 抽屉（`transform: translateX(-100%)→0` + zoom 0.6）；chip tooltip 在手机改全屏 Modal 解决 zoom:0.6 偏移
- **memoryLinkParser 白名单**（1.6.233）：discriminated union `{open|allow|reject}` + 白名单（任何 scheme 一律 reject，仅放行 `#anchor` 与单段 `.md` basename），44 case 单测
- **load more history 兜底**（1.6.231）：`_oldestTs` 防御 guard 防 `before=null` 拼出 400 请求；失败 toast 反馈 + 18 语言 i18n
- **UltraPlan 模板瘦身**（1.6.233）：codeExpert 4 项瘦身（删二次 AskUserQuestion / 量化"spawn 2-3 review agents" / P0+P1 选择性采纳 / git diff 判空 / `git rev-parse --show-toplevel`）；researchExpert 加 AskUserQuestion Pre-requisite；同步 18 个 `concepts/<lang>/UltraPlan.md`

### 1.6.200 ~ 1.6.219 (2026-04-23 ~ 2026-04-28) — Scratch 终端基建、Per-message 模型头像、Windows ESM 全适配、MDXEditor 引入、Proxy Profile 隔离、deepseek 1M、history 归档

- **Scratch 终端首版**（1.6.219）：独立多 tab + PTY 隔离 + 拖拽复序 + focus border 结构化预留（为 1.6.220+ 完善铺路）
- **工具栏快捷按钮 paste 块**（1.6.218）：紧贴 `\r` 拆分修复（窗口失焦也能立即提交，避免 tab 切换后 paste 残留）
- **MdxEditor 引入文件浏览器**（1.6.213）：`.md` 文件 GUI WYSIWYG 编辑替代之前的纯 markdown 预览；保留 Code 模式切换；移动端 zoom:0.6 适配
- **MdxEditor 解析失败自动降级**（1.6.217）：marked fallback 兜底 + Force GUI Edit 锁解除 + 1-frame 红横幅闪烁抑制
- **代码浏览器字体收敛 12px**（1.6.216）+ AskUserQuestion "Other" Enter 提交修复 + MdxEditor inline code 去背景内边距
- **History 1.6.0 ~ 1.6.199 压缩归档**（1.6.216）：旧版本详细变更归档至 git 历史，本文件保留 1.6.200+ 详情 + 1.6.0~1.6.199 5 个时间段摘要分组（180~199 / 160~179 / 130~159 / 100~129 / 50~99 / 1~49）
- **README 多语言重构**（1.6.216）：17 个 docs/README.\*.md（zh/zh-TW/en/ko/ja/de/es/fr/it/da/pl/ru/ar/no/pt-BR/th/tr/uk）结构对齐主 README，截图统一
- **/clear 触发 Header 血条乐观重置**（1.6.214）：触发 /clear 后 Header 上下文血条立即乐观重置到低位
- **/clear 后首条 user 输入错位修复**（1.6.212）：ChatView 中错位渲染问题修复 + 数据统计入口从 Header 顶部 Tag 迁移到左侧 navSidebar
- **Per-message 模型头像 1v1 严格匹配**（1.6.211）：消除历史消息被最新 model 污染——`getModelInfo` Map memo + `modelNameByReqIdx` carry-over + `resolveModelInfo(ts)` 闭包，多模型会话头像精准
- **模型名解析改 response 优先**（1.6.210）：避免请求阶段 model 字段不准；新增 deepseek-v4 1M 上下文识别
- **KV-Cache-Text 复制路径**（1.6.209）：用 on-model XML 形态 + formatter 抽到 lib/；SubAgent KV-Cache-Text 复用同一路径
- **Windows 用户插件加载 ESM 修复**（1.6.208）：1.6.207 的 ESM 适配漏掉了用户插件路径
- **Windows ESM 全量适配**（1.6.207）：动态 `import()` 在 Windows 用 `pathToFileURL` 包绝对路径（防 `file://${path}` 模板拼接错误）；PATH 分隔符 `:` → 平台感知 `;`；多个 `require.resolve` 兼容
- **PR #70 post-review hardening**（1.6.206）：plugin 加载路径多项防御强化
- **部署后陈旧 chunk 自愈**（1.6.215）：server cache + lazy reload 修复"点 .md 文件偶现 Failed to load module script / Failed to fetch dynamically imported module"
- **Proxy Profile per-workspace 隔离**（1.6.200）：拆两层存储——`~/.claude/cc-viewer/profile.json` 仅 profiles 列表（全局共享，watchFile 跨进程 CRUD），`<projectDir>/active-profile.json` 仅 `{activeId}` 独占 workspace；多 workspace 热切换互不覆盖
- **AppHeader 主题切换 pill-style button**（1.6.200）：从 antd Switch 改为 56×30 原生 button + `role="switch"` + `aria-checked` + 太阳/月亮 SVG 切换；QR 码入口与 themeToggle / compactBtn 同高 30px 对齐
- **CountryFlag 组件抽出**（1.6.200）：从 AppHeader 右侧 18px emoji 迁到 footer 左下；字号 13px + `AbortSignal.timeout(5000)` 防悬挂；ipinfo.io 失败隐藏
- **a11y 键盘可达**（1.6.200）：QR + CountryFlag `<button>` 包裹 + `:focus-visible` 轮廓；Popover trigger 改 `['hover','focus']` Tab 聚焦即展开
- **热切换诊断日志去 apiKey 明文**（1.6.200）：`CCV_DEBUG_HOTSWITCH` 分支只输出 `authSet/xApiKeySet/matchedAuthKey/matchedXApiKey` key 名，不输出任何 key 片段（审计工具 sk- 模式不再误报）
- **Auth 替换纯函数抽取**（1.6.200）：抽 `_replaceProxyAuthHeaders`（内部，不 export），`toLowerCase()` 匹配任意大小写 `authorization` / `x-api-key`，两者都不存在时强制植入 `x-api-key`
- **测试覆盖**：1100+ → 1568 用例累计（含 `proxy-profile-isolation.test.js` 228 行 + `proxy.test.js` 11 用例 + `synthetic-classification.test.js` 9 用例）

## 1.6.0 ~ 1.6.199 版本汇总 (1.6.0 ~ 1.6.199 Version Summary)

> 以下为 1.6.0 ~ 1.6.199 所有版本的功能/修复摘要，详细变更记录已归档至 git 历史。
> Below is a condensed summary of versions 1.6.0 ~ 1.6.199. Full per-version detail lives in git history.

### 1.6.180 ~ 1.6.199 (2026-04-20 ~ 2026-04-23) — Synthetic 请求识别、Skill 管理、UltraPlan 强化、xterm 兼容修复

- RequestList 新增 `Synthetic` 类型识别 Claude Code 合成调用（Recap/Title/Compact/Topic/Summary 5 类白名单 + `tagMuted` 弱化样式）
- AppHeader 工具弹层接入「已载入 Skill」分组 + Skill 管理 Modal：CRUD 切换 user/project skill 启用态，4 色徽章 + 响应式 width，写入 `~/.claude/skills` / `<project>/.claude/skills`
- FileExplorer 支持批量文件夹拖入保留目录结构（`webkitGetAsEntry` 递归 + 深度上限 32 + 1000 文件二次确认 + 并发 3 + `wx` 独占写防 TOCTOU）
- Team 会话面板状态收敛：`endReason` 四值 + `team-runtime.js` fs 探测 + `POST /api/team-status`，消除永久 `⏱` 中间态
- UltraPlan：`+` 按钮迁出 header 改 `.variantRow`，许愿机弹层补图片缩略点击放大 + × 二次确认 + hover 蓝框 + 22×22 触控
- 撤回 `CLAUDE_CODE_NO_FLICKER=1` 默认注入（销毁 scrollback 副作用），保留 `CLAUDE_CODE_DISABLE_MOUSE=1` 保住文本选中
- 终端 Shift+Enter 换行改走 `\x1b\r` 对齐 Claude Code 2.x 官方约定，配合 `preventDefault + stopPropagation` 关闭 textarea 默认 LF 路径
- 图片上传 2000px 防线修复：删除字节回退 + 去掉 `RESIZABLE_TYPES` 白名单 + HEIC/AVIF/GIF/BMP 一律转 JPEG
- xterm.js 6.0.0 `requestMode` TDZ 修复：`vite.config.js` 切到 `terser` + `mangle: false`（Vite 顶层 esbuild 不传 build minify 阶段）
- iOS 权限面板坐标修复：用 `visualViewport.height` 替代 `window.innerHeight`（iOS Safari 忽略 `interactive-widget=resizes-content`）
- CustomUltraplanEditModal mobile 双 modal 堆叠修复：`zIndex={1200}` + 父 UltraPlan 自动关闭，编辑期间单 modal
- 接收陈旧消息修复 + 测试增强：1024 → 1180 绿用例累计

### 1.6.160 ~ 1.6.179 (2026-04-15 ~ 2026-04-20) — SSE 流式打字机、claude --thinking-display 兼容、CLAUDE_CONFIG_DIR 全链路、麦克风语音、模型头像稳定

- SSE 实时打字机覆盖：MainAgent 流式 chunk 通过 `/api/stream-chunk` POST → SSE `stream-progress` 事件 → ChatView Last Response 位 inline `▌` cursor，rAF 合批 + `React.startTransition`
- 流式渲染性能：增量 markdown `splitFrozenTail` 仅重渲尾段 + `_mdCache` LRU + Vendor chunk split（`vendor-codemirror` / `vendor-antd` 等 8 组），app chunk 3.2MB → 827KB
- 发送按钮 spinner 主线程提升修复：拆 HTML div 显式像素尺寸 + `will-change: transform` 让 Blink 提升 compositor 层
- `claude --thinking-display` 反应式回滚：`pty-manager.js` 维护 `_thinkingDisplayRejectedPaths: Set`，crash 时按 `outputBuffer` 匹配未知 option 自动重试无 flag，替代版本号探测
- `CLAUDE_CONFIG_DIR` 6 处真实运行时路径迁移（Electron theme watcher / findcc / ensure-hooks / preferences API / TerminalPanel agentTeam tooltip），新 `tc()` i18n wrapper 注入 `{configDir}` 占位
- ccv 启动 claude 默认带 `--thinking-display summarized`（Opus 4.7 thinking 默认关闭后兼容）
- Custom UltraPlan Expert：用户自定义专家模板，CRUD + `+` 按钮 + 跨组件 `ccv-presets-changed` 同步
- ChatInputBar 麦克风语音输入：`webkitSpeechRecognition` BCP47 自动跟 UI 语言，IME-safe，HTTPS/secure context 检测，`interimPreview` 绝对定位浮在 textarea 底部
- ChatView 头像稳定 3 重修复：`getModelInfo` Map memo + `modelNameByReqIdx` carry-over + `resolveModelInfo(ts)` 闭包，多模型会话 per-message 头像准确
- iPad 模式响应式扩展（`?ipad=1`）：iOS Safari 走 `transform:scale` 非虚拟化路径绕开 `minimumLogicalFontSize` 9px 钳制
- Claude logo 流式 wave 动画 + 单色 logo 浅色主题 `currentColor` 修复（GLM/Kimi/MiniMax）
- `ccv` Claude Code 2.x 兼容：扫描 `bin/claude.exe` + 平台 optional dep `@anthropic-ai/claude-code-darwin-arm64`，老 npm hook 自愈到 native hook
- 多 repo Git 支持、iPad 拖拽上传、移动端文件浏览器三层体验补齐
- ToolApprovalPanel 锚定到输入条顶边（`position: absolute; bottom: 100%`），手机端通过 `--chat-input-bar-height` CSS var 跟随
- 测试覆盖：964 → 998 绿用例累计

### 1.6.130 ~ 1.6.159 (2026-04-09 ~ 2026-04-15) — 多 Tab Electron、浅色主题、SDK 集成、自动审批、Workspace 模式、UltraPlan 体系

- Electron 多 Tab 架构：BaseWindow + WebContentsView，每 Tab 独立 fork() 子进程（proxy/server/PTY 隔离），Cmd+T/W/1-9 快捷键，常规启动/免审启动双按钮
- 浅色主题（雪山白）全套：`[data-theme]` + ~50 语义 token + 31 组件 CSS 变量化 + Antd ConfigProvider/CodeMirror/xterm 主题适配
- Agent SDK 集成：`lib/sdk-adapter.js`/`sdk-manager.js` 跑 Claude 不走 PTY，SDK plan/AskUserQuestion/canUseTool 走 WebSocket
- 工具审批面板：Bash/Write/Edit/NotebookEdit 走 PreToolUse hook bridge → web UI 审批，多设备同步 `*-resolved` 广播 + 队列 `+N queued` 徽章
- 自动审批倒计时：按模型族（Claude/OpenAI 3s、Gemini/DeepSeek/Qwen 5s、GLM/Kimi/MiniMax 10s），off/3/5/10/15/20/30/60s 可配
- Workspace 模式登录页 + Electron 多项目切换 + auto add `-c` 续会
- UltraPlan 体系完工：代码专家/调研专家 pill 切换，`+` 自定义专家，许愿机 modal/popover 双入口，文件/图片上传，`<system-reminder>` 自动包裹 + scoped instruction 限制扩散
- Markdown 操作条：复制/导出 .md/保存为图片（html2canvas）/保存到项目，hover 触发 + 节流 + actionBar 移到气泡外右侧 column 布局
- 移动端革新：底部 hamburger 菜单 + 文件浏览器 overlay + Git Diff 全屏 + iPad pad-mode 两栏 + 上下文血条铺到手机
- Markdown action bar 收纳复制按钮进下载菜单（避免覆盖 + 132 行 i18n 新 key）
- 多 repo Git 探测（项目根 + 一级子目录）+ 图片预览 + 行数 `+N -M` 徽章（含 untracked 文件）
- 主题快切（雪山白/曜石黑）+ Claude Code `/theme` PTY 命令同步 + 终端自动 focus 反馈
- File Explorer 拖拽移动 + 系统拖入导入（`/api/import-file` + 自动展开 hover 500ms）
- ImageLightbox：滚轮缩放 / 双击切换 fit / 拖拽 / iOS 安全区，对话/diff/markdown 多入口接入
- 自定义用户名/头像 CLI（`--user-name` / `--user-avatar`，本地 png/jpg/gif/webp ≤2MB 或 http URL）
- macOS 代码签名/公证（entitlements + notarize 脚本，超时降级为跳过保 CI 60min 内）
- Mermaid 渲染 + DOMPurify svg profile + 主题切换重渲

### 1.6.100 ~ 1.6.129 (2026-04-05 ~ 2026-04-09) — 自动审批基建、流式打字机预备、Mobile 增量加载、CSS 颜色统一

- 简化工具显示模式：默认折叠工具调用为紧凑 tag，Edit/Write/Agent/TaskCreate/EnterPlanMode/ExitPlanMode/AskUserQuestion 保留全展示，hover popover/click popover
- 终端 Shift+Enter 换行 + Ctrl+C 双击拦截 + bracketed paste 单块粘贴
- AskUserQuestion `PreToolUse` hook bridge：`/api/ask-hook` 长轮询 + WebSocket 路由，结构化答案绕开 PTY 模拟，超时 30s 自动恢复
- Tool 审批面板首版（Bash/Edit/Write/NotebookEdit）：黄色虚线动画边框，键盘 Tab/Esc 友好，focus 自动恢复
- 移动端 SSE 增量加载：初始 200 条，按 100 条 batch 请求 `/api/entries/page`，session 级冷热分片（8 热 + IndexedDB 冷）
- LRU cache 系列：`renderMarkdown` 1024 / `highlight` 512 / `renderAssistantText` 512，session 级增量 `buildAllItems`
- 流式 spinner / streaming border / loading pet pixel 动画
- iOS 移动版面板互换：聊天主、终端 overlay（Safari 兼容）
- 体感小修补：`mobileVirtuoso` Footer 不重渲（context prop） / 超 240 条 → 0 → race / `_processEntries` 4 pass 合并 / `setState` rAF 节流（500/s → 60/s）
- CSS 颜色 203 → 102（-49%）：rgba/rgb/named 统一 hex，灰/蓝/红/绿/黄合并，inline style 抽到 module
- ToolApprovalPanel 进入聊天区域（`position: absolute` 相对 `messageListWrap`），自动 focus Allow，Esc 拒绝
- Multi-device perm/plan/ask 广播 `*-resolved` + ask-hook 跨设备同步
- 全局设置日志目录：runtime `setLogDir()` + preferences UI + GlobalSettings concept doc 18 语言
- WebFetch/WebSearch 加入 `APPROVAL_TOOLS`，git/npm guard 合并到 perm-bridge 消除 Bash matcher 冲突
- 终端 pending 文件 tag 条 + 多设备同步 + Enter 自动注入路径 + git checkout `??` 改 `git clean -fd`
- KV-Cache popover 重构 builtin/MCP 分组 + ConceptHelp 接入
- File Explorer 右键菜单 7 项（reveal/copy path/rename/delete/new file/new dir/open terminal）+ Git Changes 右键 hover actions
- ipinfo.io 国旗 + 5s timeout 失败隐藏；`/api/import-file` 从 OS 拖文件进项目目录

### 1.6.50 ~ 1.6.99 (2026-03-28 ~ 2026-04-05) — Plan/Dangerous 审批、AskUserQuestion 多问、文件浏览器右键、PTY 镜像

- Plan 审批 GUI（ExitPlanMode）：内容预览 + Approve/Edit/Reject 按钮；危险操作（Bash/Edit/Write）琥珀色审批卡 Allow/Deny；权限拒绝红色 `Denied` 徽章
- AskUserQuestion 多问支持：multi-select Other 通过 → + Enter 提交；isMultiQuestion 标记尾问；PTY ↑↓ delay strategy 让 inquirer 重渲
- AppBase 拆分 Mobile/PC entry：动态 import code splitting，`AppBase.jsx` 共享 + `App.jsx`/`Mobile.jsx` 子类
- 文件浏览器：内联 rename（双击/F2）、可点击聊天文件路径跳转 + 自动展开目录树、文件/文件夹右键菜单、删除/`reveal in explorer`/`copy path`/`new file`/`new folder`
- markdown preview toggle for `.md` files + DOMPurify 全链路
- 多设备审批/计划/问答同步 + perm-bridge 白名单反转（只 Bash/Edit/Write/NotebookEdit 走审批）+ 32 单测
- Image Lightbox：PC 滚轮+拖拽+双击；移动端 pinch+拖拽+点击关闭；iOS safe-area
- Native teammate detection：`Agent` 工具子代理改名 `Teammate`，hook context 自动提取名字 + 颜色哈希
- 流式状态 SSE 全链路（`stream-progress`）：聊天输入条 SVG 流光边框 + Virtuoso footer spinner + 5 层渐变
- 终端剪贴板图片粘贴 + Retina 降采样 + 多设备同步 image-upload-notify
- chat textarea image paste + 文件 chip 预览 + 延迟路径注入（send 时拼接而非贴入 textarea）
- iOS Safari 移动布局：`mobileCLIBody` flex 方向修复，键盘安全
- macOS 系统头像 fallback、文件资源管理器集成（`/api/reveal-file`/`/api/open-terminal`/`/api/create-dir`/`/api/create-file`/`/api/delete-file`/`/api/rename-file`/`/api/import-file`）
- TerminalPanel chat 镜像：`pendingImages` 双向同步，textarea 不污染、send 时注入
- /api/file-raw 路径穿越 + 符号链接保护（realpathSync containment）

### 1.6.0 ~ 1.6.49 (2026-03-18 ~ 2026-03-28) — 增量重构、Teammate 显示、KV-Cache 缓存内容、SSE 心跳

- ChatView 增量重构：`buildToolResultMap` WeakMap O(1) + `buildAllItems` 单 pass + `appendCacheLossMap` append-only + Last Response 独立 state（消除 middle-insertion reflow）
- `_reqScanCache` 拆独立计数器，`isTeammate` WeakMap，`extractTeammateName` per-request cache
- Teammate 显示优化：`Teammate: name(model)` 格式 + 专属 team 图标 + per-name HSL 哈希着色 + 真实姓名从 SendMessage `routing.sender` 提取
- AskQuestionForm 抽组件 + multi-select 本地 state 隔离消除父级 re-render
- `ptyChunkBuilder.js` 纯函数生成 PTY 序列；`writeToPtySequential()` 服务端写队列；`input-sequential` WS 类型
- Mermaid 图表渲染（lazy-loaded ~460KB）+ DOMPurify svg profile + 主题适配
- Proxy Hot-Switch：`fs.watchFile` 动态切换 API URL/Auth/Model 不重启 Claude Code，profile.json 0o600
- 大 JSONL 文件 OOM 修复：服务端不再 reconstruct delta，原始 SSE 推送，前端本地 reconstruct；分块 1MB 读
- 移动端 SSE 增量首版（`since` filter + Map dedup）+ react-virtuoso 虚拟列表（24000 → 2000 DOM 节点）
- 上下文血条：`readModelContextSize()` 解析 `[1m]` 后缀，`watchContextWindow` polling 移除避免跨进程数据污染
- 国家国旗（ipinfo.io）+ drag-drop 文件上传
- SSE heartbeat 30s + 客户端 45s 自动重连（最多 10 次）
- `/api/local-log` 独立 SSE 流隔离 CLI mode + checkpoint 对齐分页
- KV-Cache popover：仅展示 `cache_control` 内容块、tools/system/messages 三段折叠、SubAgent KV-Cache-Text
- File Explorer 内联 rename、点击文件路径跳转、自动展开目录、auto-refresh on Edit/Write 检测
- AskUserQuestion `ensureAskHook` PreToolUse hook 自动注入 `~/.claude/settings.json`，xterm Ctrl+C 双击拦截 i18n toast
- TeamModal hook order violation 修复（早 return 移到 hooks 之后）
- 浅色样式诸多过渡：sticky bottom 按钮位移、虚线动画、xterm 主题, light theme palette 修补

---

## Pre-1.6 版本汇总 (Pre-1.6 Version Summary)

> 以下为 1.6.0 之前所有版本的功能摘要，详细变更记录已归档。
> Below is a condensed summary of all versions prior to 1.6.0.

### 1.5.x (2026-03-08 ~ 2026-03-17) — 上下文血条、CodeMirror 编辑器、交互式审批

- 上下文血条：「当前项目」tag 替换为 context usage 血条（绿/黄/红），statusLine wrapper 脚本捕获 `used_percentage` 推送 SSE；`getModelMaxTokens()` 模型上下文窗口映射；KV-Cache user prompt 点击跳转 + `scrollend` 动画时机 (1.5.24/26/45)
- AskUserQuestion 交互式：聊天面板内渲染 Radio/Checkbox + 提交按钮，支持单选/多选/Other 自定义输入/Markdown preview；已回答自动切换静态卡片；多问题串行 PTY 提交 (1.5.21/39/41/43)
- Plan approval UI：ExitPlanMode 卡片审批/拒绝/反馈按钮，内置默认选项 fallback 无需等 PTY 侦测 (1.5.37/39)
- CodeMirror 6 编辑器：FileContentView 从 highlight.js 迁移到 CodeMirror，支持编辑保存（Ctrl+S + `/api/file-content`）、minimap、自定义 gutter；GitDiff 点击路径跳转对应行 (1.5.3/11/16/22)
- `$EDITOR` / `$VISUAL` 拦截：Claude 编辑请求在 FileContentView 打开，保存关闭继续；服务端 editorSessions Map + WebSocket 广播 (1.5.14)
- CCV 进程管理：列出 7008-7099 端口所有实例，PID/port/命令/启动时间展示，UI 停止闲置进程；`GET /api/ccv-processes` + `POST /kill` 带安全校验 (1.5.12)
- CLI 透传改造：`ccv` 成为 claude drop-in 替换，参数直传；`ccv -logger` 独立安装 hook；`-v/-h/--version/--help` 绕过 hook；`--d` = `--dangerously-skip-permissions`；注入 Claude PID 到 `onNewEntry` (1.5.19/23/25)
- 移动端性能与体验：IndexedDB 本地缓存 + 7 天过期；消息列表分页 (末尾 240/300 + load more)；SSE 增量加载 (`since/cc` metadata) ；User Prompt 查看器 + 导出；长 bash 自动折叠；stick-to-bottom 按钮 2x 尺寸；display 设置进 mobile menu (1.5.0/5/8/10)
- iOS 专项：终端从 WebGL 降级 Canvas 解决严重卡顿；`visualViewport` + fixed positioning 修复键盘顶起导航栏；`interactive-widget=resizes-content` viewport meta；scrollback iOS=200 / Android=1000 / Desktop=3000；虚拟按键栏 touchstart preventDefault + 按键后 blur，消除按键误触发虚拟键盘 (1.5.7/17)
- Terminal 增强：文件上传按钮（PC 工具栏 + chat input）50MB 限制 + 唯一文件名；bracketed paste (`\x1b[200~`) 阻止多行粘贴误触发 submit；`ultrathink` 按钮；大写入分 32KB 跨帧避免主线程阻塞；outputBuffer ANSI 安全截断 (1.5.4/15/31/42)
- Log 管理：下载/批量删除日志（`/api/download-log`、`/api/delete-logs`）；Log 列表 List→Table 可排序；JSONL 紧凑格式 + MAX_LOG_SIZE 200MB→150MB + 合并 API 300MB 上限；Preview 列 Popover（hover/click）带 stats-worker v6→v8 缓存失效 (1.5.1/5/18/37/40)
- Git/File 联动：Claude 写操作后（Write/Edit/Bash/NotebookEdit）自动刷新 FileExplorer 和 GitChanges；Git U 状态绿标替换 `??`；侧边栏文件夹/Git 按钮改 toggle (1.5.22/27/29)
- 插件 API：`httpsOptions` hook (waterfall) 替换硬编码 HTTPS cert；`serverStarted` hook 新增 `url/ip/token`；`/api/local-url` 尊重实际协议；`proxy-errors.js` / `proxy-env.js` 移入 lib/ (1.5.21/32)
- 修复与回归：`watchLogFile()` 初始化 `lastSize` 修复重启重复广播；`proxy-errors.js` 补进 npm files array；`installShellHook` 内容比对替换过期 hook；SSE clients 数组 mutate-in-place 修复断连后失联；`claude -v/-h` 正确透传；QR popover 自适应宽度；DiffView 固定 gutter + 背景全宽；ConceptHelp dark-theme 修复 (1.5.2/6/9/20/30/34)
- 测试与覆盖率：覆盖率 line 68.98%→71.23%、branch 69.17%→72.81%；新增 `test/git-diff / log-watcher / findcc / context-watcher / upload-api / proxy-errors / updater / stats-worker` 系列单测；`npm run test:coverage` 脚本 (1.5.29/31)

### 1.4.x (2026-03-02 ~ 2026-03-07) — CLI 模式与终端集成

- CLI 模式 (`ccv -c`)：内置 PTY 终端直接运行 Claude，支持 npm/nvm 安装路径自动检测
- 分屏布局：终端 + 对话双面板，可拖拽调整比例
- 文件浏览器：树形目录、文件内容预览、minimap、支持 dot files 和 gitignore 灰显
- Git 集成：变更文件列表、统一 diff 视图（双行号）、diff minimap
- 工作区管理：多工作区切换、SSE 状态同步
- 插件系统：动态加载/卸载、启用/禁用状态管理
- 自动更新器：版本检测与自动升级
- 终端优化：WebGL 渲染 + context loss 恢复、Unicode11 CJK 支持、WebLinks、scrollback 扩容、PTY 输出批量合并
- SSE 分块加载：大日志文件分 50 条 chunk 传输，带进度指示
- 安全：LAN 移动端 token 鉴权修复
- 卸载命令 (`ccv --uninstall`)：完整清理 hooks 和配置

### 1.3.x (2026-02-28 ~ 2026-03-02) — 移动端适配与国际化

- 移动端响应式：虚拟按键栏、触摸滚动惯性、固定列宽自适应字号
- 国际化 (i18n)：支持 18 种语言（中/英/日/韩/法/德/西/葡/俄/阿/印/泰/越/土/意/荷/波/瑞典）
- 代理模式 (proxy)：拦截 Claude API 流量并记录
- 设置面板：主题、语言、显示选项等可视化配置
- 对话模式增强：thinking block 折叠/展开、工具调用结果渲染优化
- 安全：访问 token 认证、CORS 配置

### 1.2.x (2026-02-25 ~ 2026-02-27) — 对话模式

- Chat 模式：将原始 API 请求/响应重组为对话视图
- Markdown 渲染：代码高亮 (highlight.js)、表格、列表
- Thinking blocks：可折叠的模型思考过程展示
- 工具调用结果：结构化渲染 tool_use / tool_result
- 搜索功能：全文搜索对话内容
- 智能自动滚动：仅在用户位于底部时自动跟随

### 1.1.x (2026-02-25) — 数据统计面板

- Dashboard：请求统计、模型用量图表、token 消耗分析
- 缓存重建分析：按原因分类统计（TTL、system/tools/model 变更、消息截断/修改）

### 1.0.x (2026-02-24 ~ 2026-02-25) — 请求查看器

- Request/Response 详情查看器：原始请求体、响应体、流式组装
- 缓存重建分析：精确识别 system prompt / tools / model 变更原因
- Body Diff：JSON/Text 视图切换、复制按钮
- 双向模式同步：Chat ↔ Raw 模式跳转定位
- Claude Code 工具参考文档（22 个内置工具）

### 0.0.1 (2026-02-17) — 初始版本

- 拦截并记录 Claude API 请求/响应

