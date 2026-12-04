# 外部 assistant 文本订阅流（SSE）

[English](./assistant-stream.md)

一个独立的 Server-Sent Events 接口，让**第三方**系统实时订阅指定 session 或整个 project 的 **mainAgent assistant 文本**。它与 Web UI 的 `/events` 通道相互独立：你自己开一条连接，只收到纯 assistant 文本。

```
GET /api/external/assistant-stream?session=<uuid>
GET /api/external/assistant-stream?project=<name>
```

`session` 与 `project` 必须且只能给一个。

## 你会收到什么

每一**条已完成的 assistant API 响应**产生一帧（一次含工具调用的用户回合会跨多条 assistant 响应，因此多帧）：

```
event: text
data: {"text":"..."}
```

- 只提取 `{"type":"text","text":...}` 块；`thinking`、`tool_use`、`tool_result` 块**不**包含。
- 载荷用 JSON 包了一层，多行文本不会破坏 SSE 帧格式——把 `data` 当 JSON 解析后读 `.text`。
- 没有 token 级流式：一条响应的文本在其 API 响应完成时一次性发出。

控制帧：

| 事件 | data | 含义 |
|---|---|---|
| `ready` | `{"count":N}` | 补发阶段完成；N = 至今已发送的 text 帧总数（历史 + 补发期间缓冲的实时项）。此后都是实时内容 |
| `ping`  | `{}` | 30 秒心跳，可忽略 |
| `error` | `{"error":"..."}` | 终止性错误，随后连接被关闭。载荷含 `client too slow`（有界队列溢出）、`live feed replaced`（工作区已切换，请重连）、`internal stream error` |

## 连接生命周期

1. **历史补发** —— 先按从旧到新补发目标已有的 mainAgent 文本。session 粒度包含其冻结分片（`parts/<N>/`）；project 粒度按开始时间遍历所有 session。
2. **`ready`** —— 标记历史/实时的分界。
3. **实时** —— 新完成的轮次随即推送。

历史与实时做了无缝衔接：补发期间到达的轮次既不丢也不重（按请求序列去重）。重连会重新补发全量历史——本流是 at-least-once，若需 exactly-once 请自行维护游标。

## 粒度语义

- **`?session=<uuid>`** —— 只看该 session 的主 agent。UUID 会跨所有 project 定位。teammate session 会被拒绝（它没有 mainAgent）。已存在但尚无 main 轮次的 session 会连接成功、历史为空并等待。
- **`?project=<name>`** —— 看该 project 下**所有** session（合并，各 session 内部按轮次顺序）。`<name>` 是**磁盘上的项目键**（cwd basename 按 `[a-zA-Z0-9._-]` 清洗，如 `/work/app` → `app`）——直接传 cwd 路径不会命中。注意两个同名 basename 的不同 cwd 会映射到同一 project 并被合并。之后新建的 session 会自动纳入。

teammate session 与 subagent 轮次一律排除。

## 认证

本接口继承服务器全局认证（`decideAuth`）：

- **本机回环**（`127.0.0.1` / `::1`）—— 对**非浏览器客户端**（curl / 你的后端，不发送 `Origin` 头）无需凭证。
- **`?token=<ACCESS_TOKEN>`** —— 任何**跨源浏览器页面**都必须携带有效令牌（否则恶意网页可借本机浏览器获得回环信任窃读文本，故本接口对无 token 的跨站浏览器请求一律拒绝）。浏览器 `EventSource` 无法自定义请求头，所以令牌放 URL；令牌在启动时打印，也可经 `GET /api/local-url` 获取。
- **`ccv_auth` cookie** —— 同样接受（同源 UI 场景）。
- 未认证请求会先被分发层拒绝（`401`/`403`），不会到达本接口。

> 请把访问令牌当作管理员凭证：它能解锁全部 API，不只是本订阅流。与第三方共享时请据此权衡。

CORS 宽松（`Access-Control-Allow-Origin: *`），Host 白名单照常生效。

## 错误（在流建立之前）

定位失败返回非 2xx 的 JSON 体，而不是 SSE 流：

| 状态码 | body | 原因 |
|---|---|---|
| 400 | `{"error":"exactly one of session= or project= is required"}` | 参数缺失/两者都给 |
| 400 | `{"error":"invalid session id"}` | session 不是 UUID |
| 400 | `{"error":"session is not a main-agent session"}` | teammate session |
| 403 | `{"error":"cross-origin subscription requires a token"}` | 跨站浏览器请求未带有效令牌 |
| 404 | `{"error":"session not found"}` | 未知 session UUID |
| 404 | `{"error":"project not found"}` | 未知 project |
| 500 | `{"error":"live feed unavailable"}` | 实时 feed 无法启动 |

## 示例

```bash
# session，本机回环（服务监听 PORT，默认 7008，被占用会自动顺延）
curl -N "http://localhost:<PORT>/api/external/assistant-stream?session=11111111-2222-3333-4444-555555555555"

# project，远程带令牌
curl -N "http://host:<PORT>/api/external/assistant-stream?project=myapp&token=<ACCESS_TOKEN>"
```

```js
// 浏览器 / Node 18+
const es = new EventSource(`http://localhost:<PORT>/api/external/assistant-stream?project=myapp`);
es.addEventListener('text', (e) => console.log('assistant:', JSON.parse(e.data).text));
es.addEventListener('ready', (e) => console.log('历史完成，共', JSON.parse(e.data).count, '条'));
```

## 限制

- 只推**已完成**的 assistant 消息（无部分/token 级文本）。
- 不含 teammate session 与 subagent 轮次。
- 仅存 legacy v1 格式的 project 在此无内容（仅支持 v2）。
- `owner.lock` 被另一个存活 cc-viewer 进程持有的 session 仍可补发历史，但在该 owner 退出前不跟随实时。
- project 粒度按 session 各自区间合并（不做跨 session 的全局时间戳归并）。
- 工作区停止/切换会以 `live feed replaced` 关闭本流，请重连恢复（历史会重新补发）。
- 极端的磁盘写入乱序下实时偶发漏一条；重连可从历史恢复（本流为 at-least-once）。
