# set_goal

为会话设置一个目标：一个由独立评估器验证的停止检查条件。Claude 会先征求用户同意，除非用户自己的话已经要求了这个目标。

## 何时使用

- 用户要求 Claude 一直工作到某个可验证条件成立（"继续直到测试通过"）
- 长时间自主运行需要一个客观的完成标准

## 启用方式

- 需要 `/goal` 可用：必须启用工作区信任和 hooks；当 `disableAllHooks` 为 true 或设置了 `allowManagedHooksOnly` 时不可用。
- 不能在 agent（子 agent）上下文中使用。
- 在近期版本中由 `ProposeGoal` 更名而来（SDK 输入类型仍是 `ProposeGoalInput`）；名称是小写 snake_case。

## 参数

- 目标/条件文本，以及是否需要用户批准——参见会话中公示的 schema。行为与前任 `ProposeGoal` 的文档一致。

## 注意事项

- 条件由独立评估器检查，因此请客观地表述——"所有测试通过" 可行，"代码很好" 不可行。
- 用户未主动要求的目标需要其批准后才能生效。
- 前身：[ProposeGoal](Tool-ProposeGoal.md)——这是同一套会话目标机制，只是用了之前的名称。
