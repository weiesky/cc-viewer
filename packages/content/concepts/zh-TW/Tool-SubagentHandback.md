# SubagentHandback

將子 agent 的最終報告交付給接收其結果的對話。在 auto 模式下，本機子 agent 正是透過它把結論交回父對話。

## 使用時機

- 在 auto 模式下執行的子 agent 內部，工作已經完成、最終摘要必須送達接收方對話時

## 啟用方式

- 在 auto 模式下，對透過 `Agent` 啟動的本機子 agent 預設開啟（不含 fork）。
- 以 `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK` 停用。
- 需要 Claude Code ≥ 2.1.271。

## 參數

- 由工作階段中公告的 schema 描述；預期包含一個承載最終報告/摘要文字的欄位。

## 注意事項

- 交回是*遞送*步驟，而不是額外工作：撰寫父對話需要的內容（結論、檔案路徑、注意事項），並一次交回。
- Fork 的子 agent 不會交回——它們的上下文會直接傳回父對話。
