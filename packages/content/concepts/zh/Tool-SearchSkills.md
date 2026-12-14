# SearchSkills

按关键词在 claude.ai skill 目录中搜索用户可启用的 skill。

## 何时使用

- 用户询问某项任务有哪些 skill 可用（"有没有针对 X 的 skill？"）
- 你想先推荐某个 skill，再通过 `SuggestSkills` 建议它

## 启用方式

- 仅在云端会话或 Desktop 应用中可用（与暴露 `ListPlugins` / `ListSkills` 的是同一类会话）。
- 在第三方提供商或普通终端会话中不可用。

## 参数

- `query` / `keywords`（可选）：用于过滤目录的搜索词。确切字段名由会话中公示的 schema 描述。

## 示例

### 示例 1：搜索与代码审查相关的 skill

```
SearchSkills(query="code review")
```

## 注意事项

- 这里搜索的是可添加 skill 的*目录*；要查看会话中已启用的 skill，请使用 `ListSkills`。
- 与 `SuggestSkills` 搭配使用，为你找到的 skill 渲染添加卡片。
