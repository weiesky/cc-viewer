# ArtifactCheck

检查发布 artifact（或 design-sync 项目）的前置条件，并在条件不满足时报告为什么无法继续发布。

## 何时使用

- 发布之前，确认会话符合条件（套餐、登录、能力），而不是在发布中途失败
- 诊断被拒绝的发布：该工具会报告哪个前置条件未满足

## 启用方式

- 属于 artifact 工具集；与 `Artifact` 相同的门槛。相关标志 `CLAUDE_CODE_ARTIFACT_TOOLSET` / `CLAUDE_CODE_ARTIFACT_VERIFY` 存在于 2.1.346 二进制中；它们与此工具的确切映射并未公开文档化。

## 参数

- 由会话中公示的 schema 描述；预期包含要检查的 artifact URL 或发布意图。

## 注意事项

- 确切行为是从二进制证据（权限规则和 token 核算字符串）推断的——依赖细节之前请对照你的版本核实。
- 检查通过并不会发布任何东西；请随后使用 `Artifact` 工具本身。
