# ShareOnboardingGuide

上傳工作區的 `ONBOARDING.md` 並傳回一個分享連結，隊友可以在 Claude Code 中開啟它來開始自己的入門引導。

## 使用時機

- 在 `/team-onboarding` 期間，入門指南寫好或更新之後，使用者希望分發它時

## 啟用方式

- 方案層級門檻：需要 Team 或 Enterprise 方案的 claude.ai 訂閱。
- 從 `/team-onboarding` 流程中呼叫；並非普遍適用於其他工作階段。

## 參數

- 由工作階段中公告的 schema 描述；通常是入門引導文件的路徑（預設 `ONBOARDING.md`）。

## 注意事項

- 傳回的連結旨在被分享——請把上傳的指南視為團隊可見的內容，而不是私人筆記。
- 如果工作區還沒有 `ONBOARDING.md`，請先寫一份；該工具分享的是已存在的內容。
