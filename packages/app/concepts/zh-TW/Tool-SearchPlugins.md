# SearchPlugins

依關鍵字在 claude.ai 外掛目錄中搜尋使用者可安裝的外掛。

## 使用時機

- 使用者詢問某個工具或工作流程有哪些外掛可用（「Slack 有外掛嗎？」）
- 你想先推薦某個外掛，再透過 `SuggestPluginInstall` 渲染安裝卡片

## 啟用方式

- 僅在雲端工作階段或 Desktop 應用程式中可用（與公開 `ListPlugins` 的是同一類工作階段）。
- 在第三方供應商或一般終端機工作階段中無法使用。

## 參數

- `query` / `keywords`（選擇性）：用於篩選目錄的搜尋詞。確切欄位名稱由工作階段中公告的 schema 描述。

## 範例

### 範例 1：搜尋與 Slack 相關的外掛

```
SearchPlugins(query="slack")
```

## 注意事項

- 這裡搜尋的是*目錄*；若要查看已啟用的外掛，請使用 `ListPlugins`。
- 搭配 `SuggestPluginInstall`，為你找到的外掛渲染安裝卡片。
