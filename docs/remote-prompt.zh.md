# 远程 Prompt 注入（`POST /api/remote-prompt`）

> English: [remote-prompt.md](./remote-prompt.md)

---

## 1. 用途

`POST /api/remote-prompt` 让**外部**脚本、服务或 agent 向本 cc-viewer 进程管理的会话写入一段 Prompt —— 不经过 Web UI 的 WebSocket。

两种投递模式：

- **`btw`**（默认）—— 排队，下一个 turn 边界（当前 turn 结束后）投递。非打断的旁注。
- **`force`** —— 立即打断当前正在运行的 turn 并立刻插入（尽力而为，见 §6）。

## 2. 适用范围

该接口只能触达**本** cc-viewer 服务器进程拥有的会话：

- **PTY 模式**（默认 CLI，即不加 `--sdk` 的 `ccv`）—— 由 pty 中的 `claude` TUI 承载的会话。
- **SDK 模式**（`ccv --sdk`，`CCV_SDK_MODE=1`）—— 由常驻 Agent-SDK query 承载的会话。

**不支持**：由 detached IM worker 进程运行的会话（Pi harness 上的钉钉 / 飞书 / 企业微信 / Discord）。这些会话对本服务器不暴露注入接口，请通过对应 IM 平台驱动。

## 3. 认证

该接口是**管理 / 远程控制**面，与定时任务写入接口采用完全相同的守卫：

- **loopback 天然是 admin**。在本机 `curl http://127.0.0.1:7008/...` 无需凭证。
- **远程调用方**需以与 Web UI 相同的方式认证：
  - `?token=<ACCESS_TOKEN>`（启动 URL 中打印的 token），或
  - 密码登录后设置的 `ccv_auth` cookie（`POST /api/auth/login`）。
- 请求的 `Host` 必须在白名单内（loopback、局域网 IP、`CCV_ALLOWED_HOSTS` 或 `CCV_BASE_URL` 的 host）—— 见 [base-url.zh.md](./base-url.zh.md)。
- **同源守卫**：跨站浏览器页面会被拒绝（`403`）。不发送 `Origin` 头的 CLI / curl / 原生客户端可通行 —— 脚本里请不要加外站 `Origin` 头。

> 远程调用时优先用 cookie 而非 `?token=`：URL 中的 token 可能泄入代理/访问日志与 shell 历史。

## 4. 请求

`POST /api/remote-prompt` —— JSON 请求体（≤ 10 MB），`Content-Type: application/json`。

| 字段 | 类型 | 必填 | 规则 |
|---|---|---|---|
| `text` | string | 是 | trim 后非空；≤ 20000 字符。 |
| `mode` | `"btw"` \| `"force"` | 否 | 默认 `"btw"`。 |
| `project` | string | 三选一 | 项目名（cwd basename 的 sanitize 形式）或绝对 cwd。≤ 256 字符。 |
| `sessionId` | string | 三选一 | Claude 会话 UUID。≤ 256 字符。 |
| `instanceKey` | string | 三选一 | 精确的活注册表键（`ccv-<hex>`）。≤ 256 字符。 |

`project` / `sessionId` / `instanceKey` 至少提供一个。多余的未知字段会被忽略。

## 5. 目标选择

多字段同时提供时的优先级：**`instanceKey` → `sessionId` → `project`**。所有提供的字段必须与解析出的会话一致 —— 矛盾时返回 `409 target_mismatch`，而不会错投到别的会话。

- `instanceKey` —— 精确、无歧义。未知 → `404`。绝不降级到更弱的锚点。
- `sessionId` —— 解析到其所属的活实例。
- `project` —— 必须恰好匹配一个活会话（按项目名或绝对 cwd）。0 个 → `404`；2 个及以上 → `409 target_ambiguous`，并附 `candidates` 列表供你消歧。

**发现目标**：用 `GET /api/live-processes` 列出活目标（返回 `project`、`cwd`、`instanceKey`、`active`，以及逐行 `busy` 布尔——该工作区有未完成请求时为 true）。`sessionId` 是已产生至少一个 turn 的会话的 transcript UUID。

```json
{
  "ok": false,
  "error": "target_ambiguous",
  "candidates": [
    { "engine": "pty", "instanceKey": "ccv-aaa", "sessionId": null, "project": "cc-viewer", "cwd": "/a/cc-viewer", "active": false },
    { "engine": "pty", "instanceKey": "ccv-bbb", "sessionId": "a988…", "project": "cc-viewer", "cwd": "/b/cc-viewer", "active": true }
  ]
}
```

## 6. 模式语义

| | `btw` | `force` |
|---|---|---|
| 打断当前 turn | 否 | 是（尽力而为） |
| 投递时机 | 下一个 turn 边界 | 打断后立即 |
| HTTP 成功码 | `202` | `200` |
| `delivery` 字段 | `"queued"` | `"interrupting"` |

- **`btw`** 进入会话的忙碌队列，在当前 turn 结束时注入。若队列被 Stop 挂起，`btw` 消息会等到新 turn；`force` 发送会插队注入，但不会解除挂起（队列只在新 turn 才重新启用）。
- **`force`** 打断当前 turn，短暂等待会话转为空闲后注入。PTY 引擎下该空闲窗口很短（约 2 s）；若超时，Prompt 会被放回队列、在下一个 turn 边界投递 —— 即 force **降级为 btw** 而非失败。SDK 引擎下 `force` 还会取消任何待处理的审批弹窗（Web UI 会被通知）；PTY 的 `force` 则会等待审批处理，同样只在约 2 s 空闲窗口内等待，超时即降级为排队。
- **PTY 瞬时写失败会丢弃该条 Prompt（不重试）。** `btw` 与 `force` 都经 chat queue 以严格锚点注入，因此一次瞬时 PTY 写错误（EAGAIN、写竞争）会被判为 target-gone 并丢弃该项，而非重新入队 —— 这与 scheduled-task 写入器的严格语义一致（防止写错会话）。该拒绝会通过 `target-gone` 广播暴露，并非静默。若需尽力投递，请让调用方在收到 `target-gone`/失败信号后自行重试，而不是依赖队列内重试。

## 7. 响应与确认语义

HTTP 响应表示**已被接纳入投递管线 —— 不代表模型已收到或回答了该 Prompt**。

`btw` → `202 Accepted`；`force` → `200 OK`。

```json
{
  "ok": true,
  "mode": "btw",
  "delivery": "queued",
  "queueId": "q_m1k2j3_ab12cd",
  "target": {
    "engine": "pty",
    "instanceKey": "ccv-a1b2c3d4e5f6",
    "sessionId": "a9883ab8-0ab7-459a-bcfd-4c8950a14384",
    "project": "cc-viewer",
    "cwd": "/Users/me/code/cc-viewer",
    "active": true
  }
}
```

- `delivery`：`"queued"`（已进入 turn 边界投递路径）或 `"interrupting"`（force 已接受；打断 + 空闲轮询 + 注入已启动，尽力而为）。
- `queueId`：仅 PTY 注入时出现（chat-queue 条目 id）。
- `cancelledApprovals`：仅 SDK `force` 出现 —— 被取消的审批弹窗数量。

## 8. 错误码

错误体：`{ "ok": false, "error": "<code>", "detail"?: "...", "candidates"?: [...] }`。（路由之前返回的认证前奏错误里，`401 Unauthorized` 与 `403 Forbidden: invalid token` 使用裸 `{ "error": "..." }` 形态、无 `ok` 字段；而 `403 host-not-allowed` 仍含 `ok: false` 与 `host` 字段。）

| HTTP | `error` | 场景 |
|---|---|---|
| 400 | `invalid_json` | 请求体不是 JSON。 |
| 400 | `invalid_body` | JSON 不是对象。 |
| 400 | `missing_text` | `text` 缺失 / 非字符串 / 空白。 |
| 400 | `text_too_large` | `text` 超过 20000 字符。 |
| 400 | `text_empty` | 控制字符清洗后文本为空（PTY）。 |
| 400 | `bad_mode` | `mode` 非 `btw` / `force`。 |
| 400 | `bad_target` | 目标字段非字符串、为空白，或 > 256 字符。 |
| 400 | `missing_target` | 三个目标字段都未提供。 |
| 401 | `Unauthorized` | 开启了密码认证，远程且无有效凭证。 |
| 403 | `Forbidden: invalid token` | token 模式下远程 token 错误。 |
| 403 | `host-not-allowed` | `Host` 不在白名单。 |
| 403 | `forbidden` | 非 admin，或跨站浏览器页面。 |
| 404 | `target_not_found` | 无匹配的活会话。 |
| 409 | `target_ambiguous` | 2+ 个活会话匹配（见 `candidates`）。 |
| 409 | `target_mismatch` | 提供的字段与解析出的会话矛盾。 |
| 409 | `busy` | `force`：打断/派发槽被占用（可重试）。 |
| 409 | `target_gone` | 解析出的会话在派发前消失（竞态）。 |
| 429 | `queue_full` | 队列达到 50 条上限（PTY 引擎为进程级共享，SDK 引擎为每会话）。 |
| 503 | `queue_unavailable` | PTY chat 队列未初始化。 |
| 503 | `sdk_unavailable` | Agent SDK 未加载 / 其他 SDK 失败。 |

## 9. 示例

向 `cc-viewer` 项目排队一条旁注（loopback，无需 token）：

```bash
curl -s -X POST http://127.0.0.1:7008/api/remote-prompt \
  -H 'Content-Type: application/json' \
  -d '{"text":"再补一个空态的测试","project":"cc-viewer"}'
```

按 `sessionId` 强制打断某个会话：

```bash
curl -s -X POST http://127.0.0.1:7008/api/remote-prompt \
  -H 'Content-Type: application/json' \
  -d '{"text":"停下来，先总结一下目前的进展","mode":"force","sessionId":"a9883ab8-0ab7-459a-bcfd-4c8950a14384"}'
```

带 cookie 的远程调用（密码部署），钉住具体实例：

```bash
curl -s -X POST "https://viewer.example.com/api/remote-prompt" \
  -H 'Content-Type: application/json' \
  -H 'Cookie: ccv_auth=<token>' \
  -d '{"text":"Ping","instanceKey":"ccv-a1b2c3d4e5f6"}'
```

挂在带路径前缀的反向代理后时，请在路径前加上你的 `CCV_BASE_URL` 路径。

## 10. 限制

- **ACK ≠ 送达。** `2xx` 只表示已接收，不代表模型已看到。
- **`force` 尽力而为**，在 PTY 引擎下可能降级为排队（见 §6）。
- **SDK 队列满已预检，但非由 SDK 层同步强制**。端点在派发前预检队列深度；若仍撞到上限（例如 Web UI 并发发送），SDK 层会在端点已返回 202 之后静默丢弃（仅广播）。若投递很关键，请复查 `GET /api/live-processes` 或队列。
- **SDK 引擎下锚点发送会移动 active 指针** —— 外部发送可能改变 Web 输入框绑定的会话。
- **只能触达本服务器的会话**；其他 cc-viewer 实例与 IM worker 不可达。
- **loopback 即 admin。** 任何能连到本机 `127.0.0.1:<port>` 的程序都能注入。这也包括经同机反向代理、`kubectl port-forward` 或 SSH `-L` 隧道到达的请求 —— 在 cc-viewer 看来这些对端是 loopback，因此无凭证即为 admin。若你用同机代理/隧道暴露 cc-viewer，本接口（以及所有 admin 路由）将对任何能连到该代理的人敞开；请在代理层限制访问，或改为监听真实远程 IP 并以 token/cookie 认证。
- **等同管理员的输入。** 文本原样投递，可包含斜杠命令（`/clear` 等）。请把该接口的调用方视为完全可信。
- **Prompt 文本可见**于会话的 Web 查看者，并写入 transcript。请勿通过本接口发送机密。
- **请求体上限**：超过 10 MB 会直接断开连接，不返回 JSON 错误。

覆盖测试：`remote-prompt.test.js`、`api-remote-prompt.test.js`、`api-remote-prompt-sdk.test.js`、`api-remote-prompt-http.test.js`。
