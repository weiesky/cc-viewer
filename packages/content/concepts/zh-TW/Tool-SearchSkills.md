# SearchSkills

依關鍵字在 claude.ai skill 目錄中搜尋使用者可啟用的 skill。

## 使用時機

- 使用者詢問某項工作有哪些 skill 可用（「有沒有針對 X 的 skill？」）
- 你想先推薦某個 skill，再透過 `SuggestSkills` 建議它

## 啟用方式

- 僅在雲端工作階段或 Desktop 應用程式中可用（與公開 `ListPlugins` / `ListSkills` 的是同一類工作階段）。
- 在第三方供應商或一般終端機工作階段中無法使用。

## 參數

- `query` / `keywords`（選擇性）：用於篩選目錄的搜尋詞。確切欄位名稱由工作階段中公告的 schema 描述。

## 範例

### 範例 1：搜尋與程式碼審查相關的 skill

```
SearchSkills(query="code review")
```

## 注意事項

- 這裡搜尋的是可新增 skill 的*目錄*；若要查看工作階段中已啟用的 skill，請使用 `ListSkills`。
- 搭配 `SuggestSkills`，為你找到的 skill 渲染新增卡片。
