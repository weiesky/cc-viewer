# CC-Viewer

🌐 **官網與功能導覽: [weiesky.github.io/cc-viewer](https://weiesky.github.io/cc-viewer/)** — 支援 18 種語言。


基於 Claude Code，提煉自身開發經驗、沉澱而成的 Vibe Coding 工具：

1. 提升能力上限，可在本機執行 /ultraPlan、/ultraReview，同時避免將專案程式碼完全暴露給 Claude 雲端；
2. 多端同時適配，可在區域網路內實現行動裝置程式設計，Web 版自適應各種場景，方便嵌入瀏覽器擴充功能、作業系統分割畫面，並提供原生安裝包；
3. 完整日誌留痕，提供 Claude Code 完整封包攔截分析能力，方便記錄日誌、分析問題、學習借鑑、逆向研發；
4. 學習經驗分享，沉澱了大量學習資料與開發經驗（詳見系統中各處的「?」中）；
5. 保持原生體驗，僅對 Claude Code 能力進行增強，對核心無任何實質性修改，保持原生體驗；
6. 適配三方模型，已適配 deepseek-v4-\*、GLM 5.1、Kimi K2.6，內建 cc-switch 能力，可隨時熱切第三方工具；代理熱切換還支援按角色分源——主 Agent、子 Agent、Teammate 可各自使用不同的代理 profile（預設跟隨主 Agent）；當主 Agent 使用內建 Default 且為官方端點時，角色分配入口隱藏、已配置分配休眠不生效。

<img width="860" alt="cc-viewer — deploy once, share with every device" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-share.svg" />

[English](../README.md) | [简体中文](./README.zh.md) | 繁體中文 | [한국어](./README.ko.md) | [日本語](./README.ja.md) | [Deutsch](./README.de.md) | [Español](./README.es.md) | [Français](./README.fr.md) | [Italiano](./README.it.md) | [Dansk](./README.da.md) | [Polski](./README.pl.md) | [Русский](./README.ru.md) | [العربية](./README.ar.md) | [Norsk](./README.no.md) | [Português (Brasil)](./README.pt-BR.md) | [ไทย](./README.th.md) | [Türkçe](./README.tr.md) | [Українська](./README.uk.md)

## Config Convergence & Cloud Sync (design doc)

How local config maps to a cloud database and the cloud-sync model (cloud-authoritative, local read-only fallback) is described in [Config Convergence & Cloud-Sync Advisory](./config-cloud-sync.md) ([中文](./config-cloud-sync.zh.md)). This is a proposal, not yet implemented.

Reverse-proxy base URL (CCV_BASE_URL): [docs/base-url.md](./base-url.md) ([中文](./base-url.zh.md)) — serve cc-viewer under a public URL path prefix (Host allowlist, WS upgrades, share/QR links follow automatically).

Remote prompt injection (POST /api/remote-prompt): [docs/remote-prompt.md](./remote-prompt.md) ([中文](./remote-prompt.zh.md)) — let an external script/agent write a prompt into a running session by project / sessionId / instanceKey, queued (btw) or interrupting (force).
* 外部 assistant 文本訂閱流（GET /api/external/assistant-stream）：[docs/assistant-stream.zh.md](./assistant-stream.zh.md)（[English](./assistant-stream.md)）—— 供第三方按 session 或 project 即時訂閱 mainAgent 的 assistant 文本（先補發歷史再即時推送）。
* 建立工作區（POST /api/workspaces/create）：[docs/workspace-create.zh.md](./workspace-create.zh.md)（[English](./workspace-create.md)）—— `ccv --cwd` 的 HTTP 鏡像：在工作區基準目錄（`CCV_WORKSPACES_ROOT`，預設 `~/cc-viewer-workspaces`）下建立 `${projectName}` 資料夾、註冊並以其為 cwd spawn 子進程（create+open，廣播 `workspace_started`）。

## 使用方式

### 前提

* 請確認已安裝 nodejs 22.19.0+；[下載安裝](https://nodejs.org)
* 請確認已安裝 claude code；[安裝教學](https://github.com/anthropics/claude-code)

### 安裝 ccv

#### 透過 npm 安裝

```bash
npm install -g cc-viewer --registry=https://registry.npmjs.org
```

#### 透過 Homebrew 安裝（macOS / Linux 推薦）

```bash
brew tap weiesky/cc-viewer
brew install cc-viewer
brew upgrade cc-viewer   # 升級請用這個，brew 安裝的 ccv 不要用 npm install -g 升級
```

#### 透過 pnpm 安裝（全域）

```bash
pnpm add -g cc-viewer
pnpm add -g cc-viewer@latest   # 升級請用這個，pnpm 安裝的 ccv 不要用 npm install -g 升級
```

### 啟動方式

ccv 是 claude 的直接替身，所有參數透傳給 claude，同時啟動 Web Viewer。

```bash
ccv                    # == claude（互動模式）
```

我最常用的指令是：

```
ccv -c --d             # == claude --continue --dangerously-skip-permissions
                       # ccv 透傳所有 claude code 的啟動參數，你可以自行任意組合使用
```

要在指定資料夾中啟動——資料夾不存在時會自動建立——使用 `--cwd`：

```bash
ccv --cwd my-project     # 先 mkdir -p ./my-project 並進入，再啟動
```

程式設計模式啟動之後，會主動開啟 web 頁面。

cc-viewer 也提供了客戶端版本：[下載連結](https://github.com/weiesky/cc-viewer/releases)

### SDK 模式（headless，`ccv --sdk`）

`ccv --sdk` 會透過 Agent SDK 執行工作階段，而不是互動式終端機——沒有主 PTY，訊息從 Web UI 發送，其他一切（工作階段日誌、串流打字機效果、用量統計）都與終端機模式相同。標頭仍保留「終端機」按鈕，但它開啟的是獨立的 scratch 多標籤 shell（與 SDK 工作階段無關），而非專案 PTY。

```bash
ccv --sdk                # 無介面工作階段；從瀏覽器聊天
ccv --sdk -c             # 繼續最近的工作階段
ccv --sdk --model sonnet # 選擇模型
```

審批（Bash/Edit/Write/WebFetch/…）會以 允許 / 拒絕 / 本次工作階段允許 的形式在瀏覽器中彈出，`AskUserQuestion` / 計畫提示則以模式對話框出現。`rm -rf`（刪除檔案）、`npm publish` 等高危命令預設硬攔截——即使帶 `--d` 亦然；僅當權限自動審批選擇「完全免審批」檔位時才解除該硬閘（僅建議用於隔離容器）。需要 `@anthropic-ai/claude-agent-sdk` 套件（隨 cc-viewer 一起打包）；若無法使用則退回終端機模式。

### 升級到 1.7.0（日誌格式 v2）

自 1.7.0 起，日誌以「每工作階段目錄」格式（wire-format v2）儲存，不再使用單一 `.jsonl` 檔案——磁碟佔用約減少 90%。既有的 v1 `.jsonl` 檔案不會被修改或刪除；日誌對話框預設會列出 v2 工作階段，並提供一個小的「檢視舊版（v1）日誌」項目（只要舊檔案還存在便會顯示），點選後會開啟 v1 檢視，可在其中檢視、遷移或刪除它們。啟動時，若發現舊版日誌，cc-viewer 會提供一鍵遷移（在使用 `claude -c` 繼續舊對話時強烈建議遷移，因為這類對話的前半部分儲存在舊檔案中）。你也可以在終端機中遷移：

```bash
ccv convert <project>   # 遷移單個專案
ccv convert --all       # 遷移所有專案
ccv verify <v1-file>    # 對照轉換後的工作階段校驗某個 v1 檔案
```

某個工作階段未通過 golden 校驗時，會被暫存到 `sessions-quarantine/` 待檢查，而不會讓整次遷移失敗——其餘工作階段照常遷移。

### 日誌模式

如果你仍習慣使用 claude 原生工具，或 VS Code 擴充功能，請使用此模式。

此模式下啟動 `claude`

會自動啟動一個日誌行程，將請求日誌自動記錄到 \~/.claude/cc-viewer/*yourproject*/sessions/ 下的每工作階段目錄（wire-format v2）

啟動日誌模式：

```bash
ccv -logger
```

在主控台無法印出具體連接埠時，預設第一個啟動連接埠是 127.0.0.1:7008。同時存在多個則往後順延，如 7009、7010

解除安裝日誌模式：

```bash
ccv --uninstall
```

### 常見問題排查 (Troubleshooting)

如果你遇到無法啟動的問題，有一個終極排查方案：
第一步：任意目錄打開 claude code；
第二步：給 claude code 下指令，內容如下：

```
我已經安裝了 cc-viewer 這個 npm 套件，但執行 ccv 之後仍然無法正常運作。請查看 cc-viewer 的 cli.js 與 findcc.js，根據具體環境，適配本地 claude code 的部署方式。適配時請盡量將修改範圍限制在 findcc.js 中。
```

讓 Claude Code 自行檢查錯誤，比諮詢任何人或閱讀任何文件都更有效！

以上指令完成後，會更新 findcc.js。如果你的專案經常需要本地部署，或者 fork 出去的程式碼經常需要解決安裝問題，保留這個檔案就好。下次直接 copy 檔案即可。現階段很多專案和公司使用 claude code 都不是 Mac 部署，而是伺服器端託管部署，所以我剝離了 findcc.js 這個檔案，方便後續追蹤 cc-viewer 的原始碼更新。

注意：本應用與 claude-code-switch、claude-code-router 是衝突的，存在 proxy 競爭的問題，使用時務必關閉 claude-code-switch、claude-code-router，cc-viewer 內部提供了代理熱更新的功能可以平替。

### 其他輔助指令

查閱：

```bash
ccv -h
```

### 靜默模式 (Silent Mode)

預設情況下，`ccv` 在包裹 `claude` 執行時處於靜默模式，確保你的終端輸出保持整潔，與原生體驗一致。所有日誌都在背景捕獲，並可透過 `http://localhost:7008` 檢視。

設定完成後，正常使用 `claude` 指令即可。造訪 `http://localhost:7008` 即可開啟監控介面。

## 功能

### 排程任務

從「+」選單（聊天輸入列或終端機工具列）開啟「設定排程任務」，即可讓一則 prompt 依排程自動執行：預設（每小時/每天/工作日/每週）、自訂 5 段 cron 或一次性時間。每個任務可把 prompt **注入目前會話**（忙碌時排隊，如同親自輸入），或**新增獨立的無頭會話**執行（僅 SDK 模式），上下文乾淨。任務定義與排程狀態持久化在 `preferences.json`（`scheduledTasks` 鍵），執行歷史（每任務最近 20 筆）存於資料目錄下的 `scheduled-task-runs.json`；依伺服器時區排程並帶每任務抖動以避開整點集中觸發；跨進程檔案鎖防止重複執行，重啟或睡眠後會在 7 天內補跑最近一次錯過的執行。支援 **Run now**、暫停/恢復、刪除，並保留最近 20 筆執行歷史（獨立會話任務可跳轉對應會話）。注意：任務只在 `ccv` 執行期間觸發。任務內容複用 UltraPlan 輸入面板：可選專家範本 tab（預設「空範本」，不包裹範本），並支援貼上/上傳附件——範本包裹與路徑前綴在觸發時才組裝。

### 程式設計模式

使用 ccv 啟動後可以看見：

<img height="765" width="1500" alt="image" src="https://github.com/user-attachments/assets/ab353a2b-f101-409d-a28c-6a4e41571ea2" />

你可以在編輯完成後直接查看程式碼 diff：

<img height="728" width="1500" alt="image" src="https://github.com/user-attachments/assets/2a4acdaa-fc5f-4dc0-9e5f-f3273f0849b2" />

雖然你可以打開檔案手動程式設計，但並不推薦使用手動程式設計，那是古法程式設計！

### 行動端程式設計

你甚至可以掃描 QR Code，在行動裝置上進行程式設計：

<img height="1460" width="3018" alt="image" src="https://github.com/user-attachments/assets/8debf48e-daec-420c-b37a-609f8b81cd20" />

<img height="790" width="1700" alt="image" src="https://github.com/user-attachments/assets/da3e519f-ff66-4cd2-81d1-f4e131215f6c" />

滿足你對行動端程式設計的想像，另外還有外掛機制，如果你需要針對自己的程式設計習慣客製化，後續可以關注外掛 hooks 的更新。

### 按模型定制系統提示詞

**編輯系統提示詞**模態框（漢堡選單 → 編輯系統提示詞）採用分頁設計：

* **預設**分頁：將 `CC_SYSTEM.md`（覆蓋）或 `CC_APPEND_SYSTEM.md`（追加）寫入目前工作區，下次 ccv 啟動時注入。
* **模型分頁**：按名稱新增模型（`opus`、`Gemini3`……），作用範圍可選**全域**（`~/.claude/cc-viewer/system_prompt/`）或**工作區**（`<project>/system_prompt/`）；每個分頁有獨立的追加/覆蓋開關和預覽。比對先鎖定解析出的模型 ID 中的家族（名稱需與家族一致，忽略大小寫與 `vendor/` 等廠商前綴），版本號只在同族條目中排序消歧、不會讓比對落空——`opus` 可比對到 `claude-opus-4-8[1m]`，`deepseek-v4-flash` 條目也可套用到 `vendor/DeepSeek-V4.1-Flash-1017`。工作區優先於全域，名稱最長者勝出，比對到的條目完全取代預設檔案。
* **內建預設**：調優 system prompt，深度適配了 Kimi、DeepSeek、Qwen、GLM 的模型——解析出的模型匹配且沒有你自己的條目時自動注入（你自己的檔案永遠優先）。可透過分頁上的 × 停用某個內建項目。
* system 文本在工作階段中途跟隨熱切換的主模型，按（工作階段，模型）固化（KV-cache 僅在切換時重建一次）。分頁儲存為空白即刪除該條目。設定 `CCV_DISABLE_AUTO_SYSTEM_PROMPT=1` 可停用所有自動注入，或設定 `CCV_DISABLE_LIVE_SYSTEM_PROMPT=1` 僅停用工作階段中跟隨。

### 日誌模式（檢視 claude code 完整對話）

<img width="860" alt="cc-viewer — wire-level capture and packet decomposition" src="https://raw.githubusercontent.com/weiesky/cc-viewer/main/docs/cc-viewer-proxy.svg" />

* 即時擷取 Claude Code 發出的所有 API 請求，確保是原文，而不是被閹割之後的日誌（這非常重要！！！）
* 自動辨識並標記 Main Agent 與 Sub Agent 請求（子類型：Plan、Search、Bash）
* MainAgent 請求支援 Body Diff JSON，折疊顯示與上一次 MainAgent 請求的差異（僅顯示變更/新增欄位）
* 每個請求行內顯示 Token 用量統計（輸入/輸出 Token、快取建立/讀取、命中率）
* 相容 Claude Code Router（CCR）及其他代理場景 — 透過 API 路徑模式兜底匹配請求

<a href="https://www.star-history.com/?repos=weiesky%2Fcc-viewer&type=date&legend=top-left">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&theme=dark&legend=top-left" />

    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left" />

    ![Star History Chart](https://api.star-history.com/chart?repos=weiesky/cc-viewer&type=date&legend=top-left)
  </picture>
</a>

## License

MIT
