# `@tewio/agent-runtime`

内嵌 **Pi Agent（`@earendil-works/pi-coding-agent`）** 与 **SQLite（`node:sqlite`）** 的 Agent 运行时，对桌面端 / 云端暴露 HTTP + SSE 接口。

## 架构与验证

模块目录和依赖方向见 [Runtime 详细设计 §2](../../docs/agent-runtime/agent-runtime-design.md#2-模块结构与分层)。在仓库根目录执行 `pnpm --filter @tewio/agent-runtime lint` 检查分层。

`SessionService` 提供会话查询与控制。`SessionExecutions` 管理单轮执行、交互和终态，`SessionTitles` 处理可跨轮完成的标题任务。Pi 适配集中在 `engine/pi/`，队列投递和会话树追加各自管理进度。

`tests/e2e/` 按运行生命周期、历史与回放、消息队列、交互、标题、插件、MCP、资源、模型和供应商划分场景。它们共用真实的 HTTP/SSE 服务和本地模拟的模型服务。Sidecar 构建测试单独验证分发产物。

## 运行边界

- 两种模式都加载工作区和当前 `TEWIO_HOME` 下的全局 Skill。只有本地模式读取偏好、用户插件、MCP 服务和全局提示词模板。云端必须为每轮显式提供 `endpoint`。
- Pi 负责插话和追加消息的调度。Tewio 只为确认入队的输入保留 ID、通道和原文；未消费的草稿按提交顺序退回。
- 续聊时每个历史条目只解码一次。首次运行中快照按需生成并缓存完整历史时间线，再合并实时增量；`/messages` 只返回已落库的历史。
- `models.json` 的模型字段由 Pi 校验。Tewio 检查地址和密钥策略；候选文件通过校验后，从正式路径重建并发布目录，供后续刷新使用。
- `GET /skills` 和会话注入共用 Pi `loadSkills()`，按工作区、全局、配置、已启用插件包、内置的顺序合并。列表返回目录，Pi 使用实际文件路径。声明 `disable-model-invocation: true` 的技能仅支持显式 `/skill:name` 调用。
- 本地 [MCP 服务管理](src/extensions/README.md#使用-mcp) 需要鉴权。配置保存在 `mcp.json`，工具按项目和开关在每次 Execution 开始时加载。管理页只手动测试和刷新。
- 仅本地支持[用户插件管理](src/extensions/README.md)，修改插件必须鉴权。使用本机 npm 或直接引用本地路径，插件来源与停用资源独立保存于 `plugins.json`。
- `thinking_level` 省略或为 `null` 时，新会话使用 Pi 默认等级，续聊恢复历史等级。显式选择（包括 `off`）由 Pi 适配模型能力并记录在会话树中。
- 桌面端先读 `GET /sessions/:id/snapshot`，再通过 `execution_id` 和 `Last-Event-ID` 增量订阅。详见[会话一致性](../../docs/agent-runtime/agent-runtime-design.md)。
- `POST /sessions/:id/abort` 返回 204 前会等待本轮结束、异步扩展关闭和最终持久化。无法取消的准备钩子需要先返回；已发出的请求只能尽力中止。
- 每轮由 Pi `AgentSessionRuntime` 负责关闭扩展。显式 endpoint 使用独立内存目录和凭据，带 `base_url` 时通过 `registerProvider()` 注册模型，不创建临时配置文件。
- 本地 API Key 明文保存在 `auth.json`。云端启用前还需处理环境凭据回退和上游错误回显。权限审批目前只保留接口。
- `pnpm build:runtime` 将 Runtime 与工作区协议编译到 `dist/`，再按锁文件生成独立的 `out/`。单独部署时一起复制 `out/dist/` 与 `out/node_modules/`，运行 `node dist/main.js`。Pi 使用原生 Node 模块解析加载 Worker 和 WASM。CodeMode 沿用 Pi SDK 的按需启用方式，由 Plugin 调用 `createCodemodeExtension()` 注册并通过 `setActiveTools()` 激活。

## 常用命令（仓库根目录）

```bash
pnpm --filter @tewio/agent-runtime lint
pnpm --filter @tewio/agent-runtime typecheck
pnpm --filter @tewio/agent-runtime build
pnpm --filter @tewio/agent-runtime test
```
