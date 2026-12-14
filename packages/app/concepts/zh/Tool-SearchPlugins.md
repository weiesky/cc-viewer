# SearchPlugins

按关键词在 claude.ai 插件目录中搜索用户可安装的插件。

## 何时使用

- 用户询问某个工具或工作流有哪些插件可用（"Slack 有插件吗？"）
- 你想先推荐某个插件，再通过 `SuggestPluginInstall` 渲染安装卡片

## 启用方式

- 仅在云端会话或 Desktop 应用中可用（与暴露 `ListPlugins` 的是同一类会话）。
- 在第三方提供商或普通终端会话中不可用。

## 参数

- `query` / `keywords`（可选）：用于过滤目录的搜索词。确切字段名由会话中公示的 schema 描述。

## 示例

### 示例 1：搜索与 Slack 相关的插件

```
SearchPlugins(query="slack")
```

## 注意事项

- 这里搜索的是*目录*；要查看已启用的插件，请使用 `ListPlugins`。
- 与 `SuggestPluginInstall` 搭配使用，为你找到的插件渲染安装卡片。
