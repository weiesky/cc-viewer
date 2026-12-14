# set_goal

為工作階段設定一個目標：一個由獨立評估器驗證的停止檢查條件。Claude 會先徵求使用者同意，除非使用者自己的話已經要求了這個目標。

## 使用時機

- 使用者要求 Claude 一直工作到某個可驗證條件成立（「繼續直到測試通過」）
- 長時間自主執行需要一個客觀的完成標準

## 啟用方式

- 需要 `/goal` 可用：必須啟用工作區信任和 hooks；當 `disableAllHooks` 為 true 或設定了 `allowManagedHooksOnly` 時不可用。
- 不能在 agent（子 agent）上下文中使用。
- 在近期版本中由 `ProposeGoal` 更名而來（SDK 輸入類型仍是 `ProposeGoalInput`）；名稱是小寫 snake_case。

## 參數

- 目標/條件文字，以及是否需要使用者核准——參見工作階段中公告的 schema。行為與前任 `ProposeGoal` 的文件一致。

## 注意事項

- 條件由獨立評估器檢查，因此請客觀地表述——「所有測試通過」可行，「程式碼很好」不可行。
- 使用者未主動要求的目標需要其核准後才能生效。
- 前身：[ProposeGoal](Tool-ProposeGoal.md)——這是同一套工作階段目標機制，只是用了之前的名稱。
