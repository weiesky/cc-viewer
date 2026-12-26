# CC Viewer 混合后端实施计划

> 本文保留实施前或早期阶段的记录。最新实现、开关与验收结果见[日志回放验证](log-replay-validation.zh.md)。

> **2026-12-26 正确性复审更新**　固定历史样本的性能数据仍可参考。并发追加和分片轮转存在可复现的读取错误，暂缓发布本轮读路径改动。最新结论见[日志构建与回放正确性复审](log-replay-correctness.zh.md)。

基线 main / 8cf98de2，参考[可行性研究](node-rust-backend-feasibility.zh.md)。不改变 Wire v2/v3、CLI、授权和插件接口。按以下顺序交付，每步执行本地检查。实验路径先关闭，达到研究报告的性能与平台门槛后再扩大启用范围。

| 阶段 | 交付内容 | 进入下一阶段的检查 |
|---|---|---|
| P0 | 可重放的合成负载、CPU、RSS、事件循环与输出摘要 | 固定输入建立原版基线 |
| P1 | 合并详情、复用回放、冷包仅共享在途任务 | 对照摘要、回放与缓存回归测试 |
| P2 | 有界 Worker、断连取消、按帧传输与降级 | 输出等价、共享和取消测试、测量交互停顿 |
| P3 | 可选 Rust 只读索引和窗口读取 | Rust 单测、Node 集成、异常和不完整文件退回原实现 |
| P4 | 平台构建、包验证、灰度与回滚 | 本机包实测、跨平台 CI 配置、发布前门槛清单 |

工程交付与正式上线独立记录。没有执行的目标平台测试不计为通过。

## 实施结论

2026-12-25，本机 macOS arm64、Node 24.14.0、临时 Rust 1.101.0 工具链。P0 到 P4 的代码、测试和本机构建已经落地。**建议保留默认 Node 优化，将 Worker 和 Rust 留在显式试用阶段。** 当前结果支持继续做真实负载验证，尚不足以全面启用。没有改历史数据、切换线上流量、提交版本号或发布安装包。

最大收益来自消除重复回放。227 MiB 合成会话里，默认路径的读取计算中位耗时降低约 84%，Node 进程峰值 RSS 中位数降低约 70%。同样的输入中，Rust 在优化后 Node 路径上再节省约 10% 时间。Worker 能明显缩短最长停顿，但增加启动和传输成本。Worker 加 Rust 的峰值比默认路径高约 15%，仍超过 110% 的试点上限。后续最值得做的是减少 Pass B 整体物化，以及让客户端接收速度直接约束帧生成。

## P0 证据和复现

[原始结果 CSV](hybrid-backend-samples.csv) 共 76 条。输入由 [bench-cold.mjs](../../scripts/bench-cold.mjs) 在独立临时目录生成，每 50 条一次快照，单 main、单 epoch，含中文和转义字符。基线用 8cf98de2 导出的原始 packages/app 运行同一脚本，依赖环境相同。每次启动新进程，不清操作系统文件缓存。

### 读取计算

窗口 1000，单订阅者，每组运行 3 次，取中位数。表格每格为 **耗时 ms / Node 峰值 RSS MiB**。Worker、Rust 列使用 force，仍遵守数据适用条件。每个样本的元数据、帧、覆盖集合和最近三条详情的 SHA-256 在五种配置下均一致。

| 输入 | 原版 | 当前默认 | Worker | Node + Rust | Worker + Rust |
|---|---:|---:|---:|---:|---:|
| S，0.13 MiB | 10 / 62 | 5 / 60 | 46 / 80 | 6 / 60 | 49 / 80 |
| M，24.8 MiB | 266 / 370 | 87 / 227 | 180 / 329 | 98 / 218 | 181 / 297 |
| L，52.6 MiB | 529 / 612 | 162 / 347 | 286 / 439 | 166 / 333 | 286 / 422 |
| XL，227 MiB | 4971 / 2615 | 811 / 782 | 1229 / 954 | 731 / 768 | 1129 / 897 |

XL 的原版峰值波动约 1.8–2.6 GiB。默认路径与 Worker 加 Rust 的最长 2 ms 定时采样间隔中位数约 405 ms 和 7 ms。Rust 让 Node 少扫描 100,490,000 字节的原文前缀，Rust 自身仍需读前缀。窗口缩到 200、3 个同键订阅者时，三种模式都只计算一次，影子位置匹配，自动模式跳过 200,982,836 字节。索引针对帧构造，分类仍需完整回放。

### 服务端路由

调用真实 serveEventStream，内存接收器从 load_start 到 load_end 逐帧计算摘要。每组一次，取最慢订阅者的 load_end 时间。所有同场景的帧摘要一致。网络传输、页面绘制、真实终端回显均未计入。

| 场景 | 原版 ms | 当前默认 ms | Worker + Rust ms |
|---|---:|---:|---:|
| L，窗口 1000，1 个连接 | 575 | 204 | 341 |
| L，窗口 200，4 个连接 | 561 | 211 | 277 |
| M，窗口 0，8 个连接 | 482 | 338 | 437 |
| XL，窗口 200，1 个连接 | 4008 | 874 | 949 |

L 的 4 连接模拟每次 drain 等待 2 ms，混合路径约 294 ms，与无延迟版本的内容一致。8 连接同时向快速接收端发送时，加入分批让出事件循环后，混合路径的最长采样间隔从 261 ms 降至 14.5 ms。该数值包含接收器哈希开销。

CSV 的 bundle 行记录从读取到详情构造结束的时间。wire 行记录路由首个 load_start 和 load_end。峰值取进程启动后的 maxRSS，包括生成样本和同进程 Worker，不含独立 Rust 子进程，CPU 同理。readBytes 来自 Node JSONL 迭代器，不等于物理磁盘 I/O。原版没有该计数，CSV 留空。样本次数不支持生产 p95 或 p99 结论。

在仓库根目录执行以下命令，参数依次为样本、窗口和相同请求并发数。仅构建原生程序需要本机提供 Cargo 和 Rust。

```sh
pnpm run bench:cold XL 1000 1
CCV_BENCH_STREAM=1 pnpm run bench:cold L 200 4
CCV_COLD_WORKER=force pnpm run bench:cold XL 1000 1

cargo test --locked --manifest-path native/ccv-index/Cargo.toml
pnpm run build:native
node scripts/check-native.mjs
CCV_NATIVE_INDEX=shadow pnpm run bench:cold XL 200 3
CCV_NATIVE_INDEX=auto CCV_COLD_WORKER=auto pnpm run bench:cold XL 200 3
CCV_BENCH_STREAM=1 CCV_BENCH_DRAIN_MS=2 CCV_COLD_WORKER=force CCV_NATIVE_INDEX=force pnpm run bench:cold L 200 4
```

## P1 至 P3 实现与回滚

| 运行开关 | 默认及回退 | 行为 |
|---|---|---|
| CCV_COLD_REUSE | 默认开，off 禁用 | seed 和分类共用请求内解析结果，按目录和 beforeSeq 隔离，文件身份、时间或长度变化时重读 |
| CCV_COLD_RING | 默认开，off 禁用 | 分类时构造最近三条已完成主请求详情，缺失时沿用单条详情读取 |
| CCV_COLD_WORKER | 默认关，off 禁用 | auto 在 journal、responses 或 main/e0 任一文件达到 8 MiB 时启用，force 用于实验 |
| CCV_NATIVE_INDEX | 默认关，off 禁用 | shadow 只比对位置。auto 对至少 32 MiB 的单 main epoch 尝试加速。force 取消大小限制。窗口起点须大于 1 |
| CCV_SHIP_NATIVE_INDEX | GitHub 仓库变量，默认关 | 设为 1 才在正式工作流中构建和收集原生程序。分发与运行时启用相互独立 |

修改启动环境后重启目标实例即可切换。先关闭 Rust，再按需关闭 Worker。回退无需清理索引、改写日志或切换 Wire 版本。完整回退缓存、分帧和调度变更需部署旧版。

- [Node 回放](../../packages/app/server/lib/v2/adapter.js) 的描述扫描省去响应正文读取。冷包只共享在途任务。历史窗口缓存至多 8 项，按字符串估算单项 8 MiB、总量 32 MiB，500 ms 到期并主动清理。这些预算只约束该缓存。
- [Worker](../../packages/app/server/lib/v2/cold-worker.js) 每个加载模块的 Node 实例同时运行 1 个任务，最多 8 个不同任务含运行中任务。同键合并，最后一个订阅者离开时取消。独立字节块每次传输不超过 1 MiB，逐块确认，超时 120 秒。执行失败在发送前回退，队列满则结束当前连接。保留客户端进度的 UTF-16 计量和网络 drain。**父线程仍会在 load_start 前持有全套帧**，块限额无法限制总 RSS，Electron 各实例之间也没有全局预算。
- [Rust 定位器](../../native/ccv-index/src/main.rs) 只通过只读 stdin 文件句柄扫描快照，返回单个字节位置。由 [Node 调用层](../../packages/app/server/lib/v2/native-index.js) 选择包内固定路径，检查文件变化和换行边界。协议 CCV1，响应上限 64 字节，子进程超时 10 秒，异常后当前模块暂停尝试 30 秒。损坏行、超限行、不可安全表示的序号或索引不可用时继续 JS 读取。没有持久化索引。主进程与短生命周期 Worker 各有自己的暂停状态。
- 用 diagnostics_channel 订阅 ccv.cold 和 ccv.jsonl 可见阶段时间、队列、降级、影子结果及 Node 读取字节。诊断消息不包含会话正文。跨线程只汇总传回读取量。

## P4 发布验证与放量条件

[平台工作流](../../.github/workflows/native-index.yml) 配置 macOS arm64 / x64、Windows x64 和 Linux x64 glibc。[发布工作流](../../.github/workflows/release.yml) 在开关开启时校验原生测试、Electron 暂存、macOS 签名及公证票据，检查实际 npm 包中的文件及执行权限。当前选择随同版主 npm 包携带四个平台文件，省去独立 npm 子包的发布与版本同步，代价是每位用户都下载额外文件。Electron 仅带当前构建主机的平台文件。普通用户无需安装 Rust。构建者本地运行 build:native 后手工打包会带上已生成的文件，纯 JS 包应从干净检出构建。

建议按以下顺序放量，每步保留上一阶段配置。

1. 先在内测机器启用 shadow，检查位置一致率和降级原因。任一内容或顺序差异立即关闭对应功能并保留脱敏复现样本。
2. 对大历史用户单独试用 Worker，再比较同样 Worker 设置下 Rust 开关前后的数据。每种代表性负载至少 100 次，覆盖冷热缓存、真实多标签、手机重连、活动写入和长时间慢连接。
3. 以原报告为准，P1 大样本读取 p95 降低至少 30%，峰值 RSS 降低至少 20%。Worker 还需要事件循环 p99 小于 20 ms、PTY 回显 p95 增量低于 30 ms、峰值不高于 P1 的 110%。Rust 相对同算法 Node 的加权 load_end p95 或全进程峰值至少再降 20%，另一项退化不超过 5%。
4. 四平台 CI、正式桌面签名与公证、安装升级和 Homebrew 验证通过后再决定是否启用分发开关。若分发有问题，关闭仓库变量并从干净检出重新构建后续版本。已安装版本可直接禁用运行时开关。

### 本地验证记录

- 默认和强制 Worker + Rust 两种配置，各 451 项 V2、events 及服务端读取相关测试通过。Rust 单测 2 项通过。覆盖跨 1 MiB 块的中文与 emoji、文件变化、断连、共享、背压、影子比较和损坏输入。
- 最新全量 CLI 复跑使用可写的独立 HOME 和仓库 test:cli 同等 Node 参数。15,590 项通过，13 项跳过，1 项失败。[code-search.test.js](../../packages/app/test/code-search.test.js#L269) 的 ripgrep 忽略规则断言在未修改的 8cf98de2 同样失败，本次没有修改搜索行为。
- pnpm run build、边界、控制字符、tarball 清单和漂移检查通过。实际 npm 包解压后成功调用 darwin-arm64 程序，移走临时副本中的可执行文件后正确返回 JS 路径。Electron 暂存目录调用通过。运行开关全部设为 off 后，L / 1000 输出摘要与原版一致。
- 工作流已做 YAML 解析检查。未执行远端四平台 CI、Windows 句柄传递、正式签名、公证、线上部署或真实设备 p95 验收。
