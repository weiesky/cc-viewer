# SubagentHandback

将子 agent 的最终报告交付给接收其结果的对话。在 auto 模式下，本地子 agent 正是通过它把结论交回父对话。

## 何时使用

- 在 auto 模式下运行的子 agent 内部，工作已经完成、最终摘要必须送达接收方对话时

## 启用方式

- 在 auto 模式下，对通过 `Agent` 启动的本地子 agent 默认开启（不含 fork）。
- 用 `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK` 禁用。
- 需要 Claude Code ≥ 2.1.271。

## 参数

- 由会话中公示的 schema 描述；预期包含一个承载最终报告/摘要文本的字段。

## 注意事项

- 交回是*交付*步骤，而不是额外工作：编写父对话需要的内容（结论、文件路径、注意事项），并一次性交回。
- Fork 的子 agent 不会交回——它们的上下文会直接返回给父对话。
