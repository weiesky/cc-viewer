# 远程工作区管理（`POST /api/workspaces/create`、`POST /api/workspaces/stop`)

> English documentation: [workspaces.md](./workspaces.md)

---

本文档覆盖本 cc-viewer server 所拥有的工作区的 HTTP(S) 管理接口：创建（§1–§8）与停止（§9）。

## 1. 用途

`POST /api/workspaces/create` 是 CLI `--cwd` 功能（`ccv --cwd <dir>`）的 **HTTP(S) 镜像**。给定一个 `projectName`，接口会：

1. 在工作区基准目录下创建 `${projectName}` 文件夹，
2. 将其注册为一个工作区，并
3. 以该文件夹为 **cwd** spawn 一个 `claude`(PTY 模式）或 Agent-SDK(SDK 模式）子进程 —— 一个全新工作区并打开。

这是 **create+open**:server 绑定新项目（`CCV_PROJECT_DIR`）并向所有已连接客户端广播 `workspace_started`，与在已存在目录上调用 `POST /api/workspaces/launch` 完全一致。server 进程本身绝不 `chdir` —— 「cd」是每个子进程的 spawn cwd 加上 `CCV_PROJECT_DIR` 环境变量，绝不是进程级切换。

当外部脚本 / 服务 / agent 需要不经过 web UI 文件浏览器就创建并打开项目工作区时使用本接口。

## 2. 范围

接口管理**本** cc-viewer server 进程拥有的工作区：

- **PTY 模式**（默认 CLI)—— 以新文件夹为 cwd，在 pty 里 spawn 一个 `claude` TUI。
- **SDK 模式**(`ccv --sdk`)—— 为新 cwd 注册 / 激活一个常驻 SDK 会话。
- **Electron 多标签** —— 转发给管理 server 的 `launchCallback`（打开新标签）；管理进程内不 spawn。

**不支持**：分离的 IM worker 进程（本 server 对它们没有注入入口）。

## 3. 认证

管理 / 远程控制接口，与 `/api/workspaces/launch`、`/api/remote-prompt` 完全相同的闸门：

- **回环地址隐式为 admin** —— `curl http://127.0.0.1:PORT/...` 无需凭据。
- **远程调用方** 按 web UI 的方式认证：`?token=<ACCESS_TOKEN>` 或 `ccv_auth` cookie(`POST /api/auth/login` 后）。
- 请求的 `Host` 必须在 allowlist 内（见 [base-url.md](./base-url.md))。
- **同源闸门**：跨站浏览器页面被拒绝（`403`)；不发送 `Origin` 头的 CLI / curl / 原生客户端可通过。

> ⚠️ server 默认绑定 `0.0.0.0`，CORS 宽松且回环地址豁免认证，因此**任何持有 ACCESS_TOKEN 的人（或任何本地进程）都是完整 admin**。远程调用优先用 cookie 而非 `?token=`(URL token 可能泄漏到代理日志 / shell 历史），并对 token 保密。应把每个请求都视为可被攻击者控制。

## 4. 配置

工作区**基准目录**是新文件夹创建所在的目录。

| 来源 | 默认值 | 规则 |
|---|---|---|
| `CCV_WORKSPACES_ROOT` 环境变量 | `~/cc-viewer-workspaces` | 绝对路径。默认在首次使用时以 `0700` 创建；显式覆盖值必须已存在（**不会**自动创建，避免掩盖拼写错误）。`~` **不**展开。 |
| `workspacesRoot` 偏好（全局设置） | _(未设置)_ | 机器全局覆盖，持久化到 `preferences.json`，可在 web UI 的**全局设置 → 默认工作区启动路径**中编辑。校验规则与环境变量覆盖完全一致（必须已存在的绝对目录，绝不能是文件系统根或敏感目录）；覆盖值必须已存在。 |

优先级为 **`CCV_WORKSPACES_ROOT` 环境变量 > `workspacesRoot` 偏好 > `~/cc-viewer-workspaces`**：设置了环境变量时优先生效，忽略偏好。清空偏好则恢复「环境变量或默认」的解析。修改偏好在下次 create 时生效（写入时会使记忆化的基准失效）。

基准在**首次使用时快照并校验**（记忆化），绝不按请求重读。它**不得**:

- 是文件系统根，
- 位于 / 是敏感路径（`~/.ssh`、`~/.aws`、`~/Library/Keychains`、`/etc` 等）的祖先或内部，
- 是日志目录（`LOG_DIR`)、Claude 配置目录或配置备份根，
- （POSIX）非当前用户所有，或组 / 全局可写。

任一检查失败接口返回 `400 invalid_base`。

## 5. 请求

`POST /api/workspaces/create` —— JSON body(≤ 4 KB),`Content-Type: application/json`。

| 字段 | 类型 | 必填 | 规则 |
|---|---|---|---|
| `projectName` | string | 是 | **名字**，不是路径。严格字符集 `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`；不允许分隔符、遍历（`..`/`.`）、全点、前导 `.`、`~`、控制字符、尾部 `.`/` `、Windows 保留名（大小写不敏感、去扩展名，仅 win32)。 |
| `forceNew` | boolean | 否 | 默认 `false`。为 `true` 时在同一 cwd 上 spawn 全新实例（`/api/workspaces/launch` 的 sibling 语义），而非重新附着到存活实例。 |

忽略未知额外字段。**不接受** `extraArgs`。

## 6. 响应

`200 OK` —— JSON:

| 字段 | 类型 | 含义 |
|---|---|---|
| `ok` | `true` | 成功。 |
| `created` | boolean | 本次调用创建了文件夹为 `true`，已存在为 `false`。 |
| `reused` | boolean | 重新激活了已存在工作区（非重复）为 `true`。 |
| `attached` | boolean | 启动器附着到存活进程 / 会话而非 spawn 新进程为 `true`。 |
| `path` | string | **canonical**(realpath 后）的工作区 cwd。任何后续调用请用这个 —— 绝不用原始名字。 |
| `projectName` | string | 规范化后的工作区名（registry 的 `projectName`)。 |
| `instanceKey` | string | 仅 `forceNew` 启动返回（新 sibling 的 key)。 |

### 幂等

重复 create 是 **不存在则创建 + 复用 / 附着**，绝不产生重复进程。同名并发 create 被串行化（按名互斥锁）：恰好一个创建并 spawn，其余复用并附着。`forceNew` 可选全新 sibling 实例。

### 错误

机器错误码（无本地化字符串 —— 这是机器契约）:

| 状态码 | `error` | 原因 |
|---|---|---|
| `400` | `invalid_json` | JSON body 格式错误。 |
| `400` | `invalid_name` | `projectName` 未通过字符集 / 保留名 / 遍历检查。 |
| `400` | `invalid_base` | `CCV_WORKSPACES_ROOT` 不可用（根 / 敏感重叠 / 权限 / 不存在）。 |
| `400` | `root_rejected` | canonical 目标是文件系统根。 |
| `400` | `sensitive_rejected` | 目标是 symlink 或重叠敏感前缀。 |
| `403` | `forbidden` | 未通过 admin + 同源闸门。 |
| `409` | `not_a_directory` | 该名字已存在但不是目录。 |
| `409` | `workspace_limit` | 达到注册表上限（50)。 |
| `500` | `mkdir_failed` | mkdir / stat 失败（EACCES、ENOSPC 等）。 |
| `500` | `internal` | 未处理错误。 |

### 回滚语义

若启动在文件夹创建并注册后失败，该文件夹与注册表条目**会保留**（与现有 `/api/workspaces/launch` 行为一致）；失效的注册表条目会在下次同名注册时被清理。没有自动回滚。

## 7. 安全范围说明

本接口的严格校验只加固 `POST /api/workspaces/create` 本身。同样的敏感路径 denylist 绕过（注册任意 cwd 如 `~` 或 `~/.ssh`，借项目豁免把 secrets 从 file-API denylist 中豁免）是 **pre-existing**，仍可经 `POST /api/workspaces/launch` 和 `POST /api/workspaces/add` 到达 —— 这两个接口接受任意 admin 提供的已存在目录。关闭该绕过是单独的、刻意的决定，刻意不在本次改动范围内。

## 8. 示例

```bash
TOKEN=f514fbb5f64e948be739fad9042a79ee   # 来自启动 URL
curl -X POST "http://127.0.0.1:7008/api/workspaces/create?token=$TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"projectName":"my-project"}'
# → {"ok":true,"created":true,"reused":false,"attached":false,
#    "path":"/Users/you/cc-viewer-workspaces/my-project","projectName":"my-project"}
```

## 9. 停止工作区（`POST /api/workspaces/stop`)

create 的对应接口：关闭本 server 所拥有的工作区进程。按请求体区分两种模式：

| 请求体 | 行为 |
|---|---|
| `{}`（空） | **关闭全部。** reap 所有 main PTY、所有 scratch PTY，以及（SDK 模式）所有常驻 SDK 会话，随后重置工作区状态并向所有 SSE 客户端广播 `workspace_stopped`。这正是 web 前端「返回工作区列表」所发送的请求。 |
| `{ "project": "...", "instanceKey": "..." }` | **精确关闭。** 只关闭匹配的工作区进程，其余工作区保持运行。复用与 `/api/live-processes/close` 共享的 live-process 关闭机制（存活者 rebind、scope/scratch 清理）。`project` / `instanceKey` 至少有一个才能选中精确模式。 |

本接口与 create（§3）受同一道 **admin + 同源** 闸门保护。

### 精确关闭请求

`POST /api/workspaces/stop` —— JSON body（≤ 4 KB），`Content-Type: application/json`。

| 字段 | 类型 | 必填 | 规则 |
|---|---|---|---|
| `project` | string | 二选一 | 工作区的 project 名 / canonical 路径。 |
| `instanceKey` | string | 二选一 | 指定实例 key（区分共享同一 cwd 的 sibling)。 |

**同时**提供两者则精确匹配该实例。只提供 `project` 会匹配该项目的所有存活实例 —— 若多于一个 sibling，则按歧义拒绝（见下）。只提供 `instanceKey` 永远无歧义。

### 精确关闭响应

`200 OK` —— JSON:

| 字段 | 类型 | 含义 |
|---|---|---|
| `ok` | `true` | 成功。 |
| `project` | string | 回显请求的项目名。 |
| `instanceKey` | string \| null | 实际关闭的实例。 |
| `killedActive` | boolean | 被关闭实例是否为当前绑定（活动）工作区为 `true`。 |
| `rebound` | object \| null | 关闭活动实例后 server 重新绑定到的存活实例（被关闭实例非活动时为 `null`)。 |

精确关闭**不**广播 `workspace_stopped` 帧 —— 该帧表示「返回工作区列表」（关闭全部），而精确关闭会让其余工作区继续运行。

### 精确关闭错误

机器错误码（无本地化字符串）:

| 状态码 | `error` | 原因 |
|---|---|---|
| `400` | `bad-json` | JSON body 格式错误。 |
| `403` | `forbidden` | 未通过 admin + 同源闸门。 |
| `404` | `not-found` | 没有匹配选择器的存活工作区。 |
| `409` | `ambiguous` | `project`（未带 `instanceKey`）匹配到多于一个存活 sibling；响应携带 `candidates`（含匹配的 instance key)—— 用显式 `instanceKey` 重试。 |
| `500` | _(message)_ | 关闭过程中的未处理错误。 |

```bash
# 关闭某个具体 sibling
curl -X POST "http://127.0.0.1:7008/api/workspaces/stop?token=$TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"project":"my-project","instanceKey":"my-project#a1b2c3"}'

# 关闭全部工作区（web UI「返回工作区列表」）
curl -X POST "http://127.0.0.1:7008/api/workspaces/stop?token=$TOKEN" \
  -H 'Content-Type: application/json' -d '{}'
```

