# ArtifactCheck

檢查發佈 artifact（或 design-sync 專案）的前置條件，並在條件不滿足時報告為什麼無法繼續發佈。

## 使用時機

- 發佈之前，確認工作階段符合條件（方案、登入、能力），而不是在發佈中途失敗
- 診斷被拒絕的發佈：該工具會報告哪個前置條件未滿足

## 啟用方式

- 屬於 artifact 工具集；與 `Artifact` 相同的門檻。相關旗標 `CLAUDE_CODE_ARTIFACT_TOOLSET` / `CLAUDE_CODE_ARTIFACT_VERIFY` 存在於 2.1.346 二進位檔中；它們與此工具的確切對應並未公開文件化。

## 參數

- 由工作階段中公告的 schema 描述；預期包含要檢查的 artifact URL 或發佈意圖。

## 注意事項

- 確切行為是從二進位檔證據（權限規則和 token 核算字串）推斷的——依賴細節之前請對照你的版本核實。
- 檢查通過並不會發佈任何東西；請隨後使用 `Artifact` 工具本身。
