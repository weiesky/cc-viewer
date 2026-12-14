# ShareOnboardingGuide

上传工作区的 `ONBOARDING.md` 并返回一个分享链接，队友可以在 Claude Code 中打开它来开始自己的入门引导。

## 何时使用

- 在 `/team-onboarding` 期间，入门指南写好或更新之后，用户希望分发它时

## 启用方式

- 套餐门槛：需要 Team 或 Enterprise 套餐的 claude.ai 订阅。
- 从 `/team-onboarding` 流程中调用；并非普遍适用于其他会话。

## 参数

- 由会话中公示的 schema 描述；通常是入门引导文档的路径（默认 `ONBOARDING.md`）。

## 注意事项

- 返回的链接旨在被分享——请把上传的指南视为团队可见的内容，而不是私人笔记。
- 如果工作区还没有 `ONBOARDING.md`，请先写一份；该工具分享的是已存在的内容。
