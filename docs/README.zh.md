# CC-Viewer

🌐 **官网与功能一览: [weiesky.github.io/cc-viewer](https://weiesky.github.io/cc-viewer/)** — 支持 18 种语言。


基于 Claude Code，蒸馏自身开发经验， 沉淀的 Vibe Coding 工具：

1. 提升能力上限，可本地化运行/ultraPlan、/ultraReview，同时避免把项目代码完全暴露给Claude云端；
2. 多端同时适配，可以实现移动端编程(局域网内)，web版自适应各种场景，方便嵌入浏览器插件、操作系统分屏，并提供native安装包；
3. 完整日志留痕，提供claude code 完整报文拦截分析的能力，方便记录日志、分析问题、学习借鉴、逆向研发；
4. 学习经验分享，沉淀了很多学习资料以及开发经验（详见系统中各处的“?”中）；
5. 保持原生体验，仅对claude code 能力上增强，对内核无任何实质性修改，保持原生体验；
6. 适配三方模型，适配 deepseek-v4-\*、GLM 5.1、Kimi K2.6，内置cc-switch能力，可以随时热切三方工具；代理热切换还支持按角色分源——主 Agent、子 Agent、Teammate 可各自使用不同的代理 profile（默认跟随主 Agent）；当主 Agent 使用内置 Default 且为官方端点时，角色分配入口隐藏、已配置分配休眠不生效。

<img width="860" alt="cc-viewer — deploy once, share with every device" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-share.svg" />

[English](../README.md) | [繁體中文](./README.zh-TW.md) | [한국어](./README.ko.md) | [日本語](./README.ja.md) | [Deutsch](./README.de.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Italiano](./README.it.md) | [Dansk](./README.da.md) | [Polski](./README.pl.md) | [Русский](./README.ru.md) | [العربية](./README.ar.md) | [Norsk](./README.no.md) | [Português (Brasil)](./README.pt-BR.md) | [ไทย](./README.th.md) | [Türkçe](./README.tr.md) | [Українська](./README.uk.md)

## 配置收敛与云端同步（设计文档）

本地配置如何映射到云数据库、以及云同步模型（云端为准、本地只读兜底），见 [配置收敛与云端同步建议](./config-cloud-sync.zh.md)（[English](./config-cloud-sync.md)）。此为设计方案，尚未实现。

反向代理公网 URL（CCV_BASE_URL）：[docs/base-url.zh.md](./base-url.zh.md)（[English](./base-url.md)）—— 把 cc-viewer 挂到带路径前缀的公网 URL 下（Host 白名单、WebSocket、分享/二维码链接自动跟随）。

远程 Prompt 注入（POST /api/remote-prompt）：[docs/remote-prompt.zh.md](./remote-prompt.zh.md)（[English](./remote-prompt.md)）—— 让外部脚本/agent 按 project / sessionId / instanceKey 向运行中的会话写入 Prompt，支持排队（btw）与打断（force）两种模式。
外部 assistant 文本订阅流（GET /api/external/assistant-stream）：[docs/assistant-stream.zh.md](./assistant-stream.zh.md)（[English](./assistant-stream.md)）—— 供第三方按 session 或 project 实时订阅 mainAgent 的 assistant 文本（先补发历史再实时推送）。
创建工作区（POST /api/workspaces/create）：[docs/workspaces.zh.md](./workspaces.zh.md)（[English](./workspaces.md)）—— `ccv --cwd` 的 HTTP 镜像：在工作区基准目录（`CCV_WORKSPACES_ROOT`，默认 `~/cc-viewer-workspaces`）下创建 `${projectName}` 文件夹、注册并以其为 cwd spawn 子进程（create+open，广播 `workspace_started`）。

## 使用方法

### 前提

* 确保已经安装好nodejs 22.19.0+；[下载安装](https://nodejs.org)
* 确保已经安装好claude code；[安装教程](https://github.com/anthropics/claude-code)

### 安装ccv

#### 通过 npm 安装

```bash
npm install -g cc-viewer --registry=https://registry.npmjs.org
```

#### 通过 Homebrew 安装（macOS / Linux 推荐）

```bash
brew tap weiesky/cc-viewer
brew install cc-viewer
brew upgrade cc-viewer   # 升级用这个，brew 安装的 ccv 不要用 npm install -g 升级
```

#### 通过 pnpm 安装（全局）

```bash
pnpm add -g cc-viewer
pnpm add -g cc-viewer@latest   # 升级用这个，pnpm 安装的 ccv 不要用 npm install -g 升级
```

### 启动方式

ccv 是 claude 的直接替身，所有参数透传给 claude，同时启动 Web Viewer。

```bash
ccv                    # == claude（交互模式）
```

作者本人最常用的命令是

```
ccv -c --d             # == claude --continue --dangerously-skip-permissions
                       # ccv 透传所有claude code 的启动参数，你可以自己任意组合使用
```

要在指定文件夹中启动——文件夹不存在时会自动创建——使用 `--cwd`：

```bash
ccv --cwd my-project     # 先 mkdir -p ./my-project 并进入，再启动
```

编程模式启动以后，会主动打开web页面。

cc-viewer提供了客户端的版本：[下载地址](https://github.com/weiesky/cc-viewer/releases)

### SDK 模式（headless，`ccv --sdk`）

`ccv --sdk` 通过 Agent SDK 运行会话，而不是交互式终端——没有主 PTY，消息从 Web UI 发送，其他一切（会话日志、流式打字机效果、用量统计）都与终端模式相同。头部仍保留「终端」按钮，但它打开的是独立的 scratch 多标签 shell（与 SDK 会话无关），而非项目 PTY。

```bash
ccv --sdk                # 无界面会话；从浏览器聊天
ccv --sdk -c             # 继续最近的会话
ccv --sdk --model sonnet # 选择模型
```

审批（Bash/Edit/Write/WebFetch/…）会以 允许 / 拒绝 / 本次会话允许 的形式在浏览器中弹出，`AskUserQuestion` / 计划提示则以模态框出现。`rm -rf`（删除文件）、`npm publish` 等高危命令默认硬拦截——即使带 `--d` 也是如此；仅当权限自动审批选择「完全免审批」档位时才解除该硬闸（仅建议用于隔离容器）。需要 `@anthropic-ai/claude-agent-sdk` 包（随 cc-viewer 一起打包）；若不可用则回退到终端模式。

### 选择 Claude 可执行文件

在本机 CCV 页面打开 **全局设置 → Claude 可执行文件**，可以选择 CLI、
`ccv run -- claude` 和桌面应用共同使用的 Claude Code。CCV 会列出在 CodeFuse、
`PATH`、npm 及常见原生安装目录中发现的候选项，也可以手动填写绝对路径或 `~/...`
路径。配置以 `claudeExecutablePath` 保存在
`~/.claude/cc-viewer/preferences.json`，下次启动时生效。

非空配置具有强制性：如果文件之后被移动、删除或不可执行，CCV 会明确报错并停止，
不会静默改用其他版本。清空该字段即可恢复自动发现。无界面环境也可以直接在上述
`preferences.json` 中写入同名配置。本配置仅允许本机管理员读写，不会向局域网客户端
暴露。CCV 启动 Claude 时会禁用 Claude Code 自身的自动升级，由所选安装来源或包管理器
负责升级。

### 升级到 1.7.0（日志格式 v2）

自 1.7.0 起，日志以「每会话目录」格式（wire-format v2）存储，不再使用单个 `.jsonl` 文件——磁盘占用约减少 90%。已有的 v1 `.jsonl` 文件不会被修改或删除；日志对话框默认会列出 v2 会话，并提供一个小的「查看旧版（v1）日志」入口（只要旧文件仍存在便会显示），点击后会打开 v1 视图，可在其中查看、迁移或删除它们。启动时，如果发现旧版日志，cc-viewer 会提供一键迁移（在使用 `claude -c` 继续旧对话时强烈建议迁移，因为这类对话的前半部分保存在旧文件中）。你也可以在终端中迁移：

```bash
ccv convert <project>   # 迁移单个项目
ccv convert --all       # 迁移所有项目
ccv verify <v1-file>    # 对照转换后的会话校验某个 v1 文件
```

某个会话未通过 golden 校验时，会被暂存到 `sessions-quarantine/` 待检查，而不会让整次迁移失败——其余会话照常迁移。

### 日志模式

如果你仍然习惯使用claude 原生工具，或者VS code插件，请使用该模式。

这个模式下面启动 `claude`

会自动启动一个日志进程自动记录请求日志到 \~/.claude/cc-viewer/*yourproject*/sessions/ 下的每会话目录（wire-format v2）

启动日志模式：

```bash
ccv -logger
```

在控制台无法打印具体端口的时候，默认第一个启动端口是127.0.0.1:7008。同时存在多个末尾顺延，如7009、7010

卸载日志模式：

```bash
ccv --uninstall
```

### 常见问题排查 (Troubleshooting)

如果你遇到无法启动的问题，有一个终极排查方案：
第一步：任意目录打开 claude code；
第二步：给claude code下指令，内容如下:

```
我已经安装了cc-viewer这个npm包，但是执行ccv以后仍然无法有效运行。查看cc-viewer的cli.js 和 findcc.js，根据具体的环境，适配本地的claude code的部署方式。适配的时候修改范围尽量约束在findcc.js中。
```

让Claude Code自己检查错误是比咨询任何人以及看任何文档更有效的手段！

以上指令完成后，会更新findcc.js。如果你的项目工程经常需要本地部署。或者fork出去的代码要经常解决安装问题，保留这个文件就可以。下次直接copy 文件。现阶段很多项目和公司用claude code都不是mac部署，而是服务端托管部署，所以作者剥离了findcc.js 这个文件，方便后续跟踪cc-viewer的源代码更新。

注意：本应用跟 claude-code-switch、cluade-code-router是冲突的，存在proxy竞争的问题，所以使用的时候务必关闭claude-code-switch、cluade-code-router，在cc-viewer内部有提供代理热更新的更能可以平替。

### 其他辅助指令

查阅

```bash
ccv -h
```

### 静默模式 (Silent Mode)

默认情况下，`ccv` 在包裹 `claude` 运行时处于静默模式，确保您的终端输出保持整洁，与原生体验一致。所有日志都在后台捕获，并可通过 `http://localhost:7008` 查看。

配置完成后，正常使用 `claude` 命令即可。访问 `http://localhost:7008` 查看监控界面。

## 附录 (本段不需要翻译成其他语言)

推荐中国🇨🇳的用户在无法使用claude 模型的情况下优先选择 deepseek 官方版本的 deepseek V4-Pro。

经过博主的验证，官方版本API提供的 deepseek V4-Pro 水位可以接近claude sonnet 4.6模型的能力。接口的调教也非常到位。

在cc-viewer中，大家可以尝试使用“代理热切换”的能力直接使用，或者把默认直接配置成 deepseek。

<img height="714" width="1500" alt="image" src="https://github.com/user-attachments/assets/425452fe-d167-42b0-b339-a05a877ef493" />

## 功能

### 定时任务

从「+」菜单（聊天输入栏或终端工具栏）打开「设置定时任务」，即可让一条 prompt 按调度自动执行：预设（每小时/每天/工作日/每周）、自定义 5 段 cron，或一次性时间。每个任务可以把 prompt **注入当前活会话**（忙时排队，如同你亲自输入），或**新建独立的无头会话**运行（仅 SDK 模式），上下文干净。任务内容复用 UltraPlan 输入面板：可选专家模版 tab（默认「空模版」，不包裹模版），并支持粘贴/上传附件——模版包裹与路径前缀在触发时才组装。

任务定义与调度状态持久化在 `preferences.json`（`scheduledTasks` 键），运行历史（每任务最近 20 条）存于 cc-viewer 数据目录下的 `scheduled-task-runs.json`，按服务器本地时区调度，并带每任务抖动以避开整点集中触发。服务端每 10s tick，并用跨进程文件锁认领每次触发，因此并行实例 / Electron 多 tab 不会重复执行。重启或睡眠后，会在 7 天内补跑最近一次错过的运行（更早的记为 `missed`，不会逐次补跑）。

支持 **Run now**、暂停/恢复、删除，并保留最近 20 条运行历史（独立会话任务可直接跳转对应会话）。触发静默进行（消息直接出现在会话里）；完成与失败会以 toast 提示。注意：任务只在 `ccv` 运行期间触发，且工作区管理（未绑定项目）进程不参与调度。

### 上下文压缩设置

从 (+) 菜单打开 **上下文压缩设置**，管理一组压缩规则——每条含标题、自定义压缩脚本、触发阈值（按上下文窗口百分比，或按 K 为单位的绝对 Token 数）和**执行时机**。当某次轮次结束检测发现上下文用量超过某条规则的阈值时，由执行时机决定行为：**用户选择**会在输入区上方浮出气泡，只有你点击 **立即压缩** 才注入 `/compact <脚本>`；**30 秒 / 3 分钟**弹出同样的气泡并倒计时，到点自动执行（不可见时暂停）；**自动执行**则不弹气泡直接注入。另有一条内置「默认压缩规则」（70% / 用户选择），不可删除，但标题/脚本/阈值/启停/执行时机均可编辑；当用量接近其阈值（≤100K）时，血条上以虚线水位线标注。手动压缩和上述提醒规则都只在空闲时执行，压缩后不会自动续跑。规则存于 `preferences.json` 的 `contextCompaction` 键，与其它偏好一样支持项目独立配置覆盖（项目 fork 可覆盖全局），SDK 与 PTY 两种模式均生效。触发逻辑对异常波动做了加固：超限读数会被截断（而非报错），用量回落到滞回线以下才重新武装，成功注入后冷却若干轮，连续失败则熔断暂停。

**自动压缩阈值**默认为当前上下文窗口的 **90%**。点击「上下文压缩设置」标题旁的齿轮，可按百分比或固定 Token 数（K）设置。弹窗会显示生效范围。已开启独立配置的项目只更新本项目，其余项目共用全局阈值。例如，200K 窗口的 90% 是 180K，1M 窗口的 90% 是 900K。强制压缩独立于提醒设置，关闭页面或禁用提醒后仍生效。每次主 Agent 的 API 请求成功结束后，服务端检查整个上下文的用量，包含工具结果、缓存输入和本次输出。达到阈值时，服务端立即打断当前轮次，使用项目的默认压缩脚本，无需确认。仅当这次强制压缩成功后，才自动继续被打断的任务。手动停止、切换会话、压缩失败或超时都会取消续跑。续跑时会要求模型先核对工具结果，避免重复操作。中断无法撤销工具已产生的副作用。

### 编程模式

在使用 ccv 启动以后可以看见：

<img height="765" width="1500" alt="image" src="https://github.com/user-attachments/assets/ab353a2b-f101-409d-a28c-6a4e41571ea2" />

你可以直接在在编辑完成以后直接查看代码diff：

<img height="728" width="1500" alt="image" src="https://github.com/user-attachments/assets/2a4acdaa-fc5f-4dc0-9e5f-f3273f0849b2" />

虽然你可以打开文件手动编程，但是并不推荐使用手动编程，那是古法编程！

### 移动端编程

你甚至可以扫码，实现在移动端设备上编程：

<img height="1460" width="3018" alt="image" src="https://github.com/user-attachments/assets/8debf48e-daec-420c-b37a-609f8b81cd20" />

<img height="790" width="1700" alt="image" src="https://github.com/user-attachments/assets/da3e519f-ff66-4cd2-81d1-f4e131215f6c" />

满足你对移动端编程的想象，另外还有插件机制，如果你需要针对自己的编程习惯定制，后续可以跟进插件的hooks更新。

### 按模型定制系统提示词

**编辑系统提示词**模态框（汉堡菜单 → 编辑系统提示词）采用标签页设计：

* **默认**标签页：将 `CC_SYSTEM.md`（覆盖）或 `CC_APPEND_SYSTEM.md`（追加）写入当前工作区，下次 ccv 启动时注入。
* **模型标签页**：按名称添加模型（`opus`、`Gemini3`……），作用域可选**全局**（`~/.claude/cc-viewer/system_prompt/`）或**工作区**（`<project>/system_prompt/`）；每个标签页有独立的追加/覆盖开关和预览。匹配先锁定解析出的模型 ID 中的家族（名称需与家族一致，忽略大小写与 `vendor/` 等厂商前缀），版本号只在同族条目中排序消歧、不会让匹配落空——`opus` 可匹配 `claude-opus-4-8[1m]`，`deepseek-v4-flash` 条目也可应用到 `vendor/DeepSeek-V4.1-Flash-1017`。工作区优先于全局，名称最长者胜出，匹配到的条目完全取代默认文件。
* **内置预设**：调优 system prompt，深度适配了 Kimi、DeepSeek、Qwen、GLM 的模型——解析出的模型匹配且没有你自己的条目时自动注入（你自己的文件始终优先）。可通过标签页上的 × 禁用某个内置项。
* system 文本在会话中途跟随热切换的主模型，按（会话，模型）固化（KV-cache 仅在切换时重建一次）。标签页保存为空即删除该条目。设置 `CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` 可禁用所有自动注入，或设置 `CCV_DISABLE_LIVE_SYSTEM_PROMPT=1` 仅禁用会话中跟随。

**从终端继续会话：**`claude -c` / `claude -r` 只有在请求经过 ccv 时才能保住注入的 system prompt（以及前缀 KV 缓存）。`ccv -logger` 安装的 shell hook 会把终端里的 `claude` 调用路由进 ccv —— 它在**新终端**里才生效（或 source 一次 rc 文件）。若绕开了它（hook 缺失、或直接调用 claude 二进制），resume 会以不同的 system 文本启动：前缀缓存被全量重写一次（下个请求重新命中；检测会静默记录到浏览器控制台）。另外缓存条目距上次请求约 5 分钟也会过期，与参数无关。拿不准时，用面板的「继续」入口续接 —— 它总会重新注入完整启动参数。

### 日志模式（查看claude code 完整会话）

<img width="860" alt="cc-viewer — wire-level capture and packet decomposition" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-proxy.svg" />

* 实时捕获 Claude Code 发出的所有 API 请求，确保是原文，而不是被阉割之后的日志（这很重要！！！）
* 自动识别并标记 Main Agent 和 Sub Agent 请求（子类型：Plan、Search、Bash）
* MainAgent 请求支持 Body Diff JSON，折叠展示与上一次 MainAgent 请求的差异（仅显示变更/新增字段）
* 每个请求内联显示 Token 用量统计（输入/输出 Token、缓存创建/读取、命中率）
* 兼容 Claude Code Router（CCR）及其他代理场景 — 通过 API 路径模式兜底匹配请求

<a href="https://www.star-history.com/?repos=weiesky%2Fcc-viewer&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&theme=dark&legend=top-left" />

    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left" />

    ![Star History Chart](https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left)
  </picture>
</a>


## License

MIT
