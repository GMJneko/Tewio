# Tewio Agent Runtime 详细设计文档（TypeScript + Hono + Pi Agent + SQLite）

> **文档状态**：已落地（`services/agent-runtime` v0.1.0，基于 `@earendil-works/pi-coding-agent@1.10.0` 进程内宿主 + `node:sqlite` WAL 持久化）
> **关联文档**：[总体架构设计文档](../architecture.md) · [桌面端前端架构设计](../desktop/desktop-frontend-design.md)

---

## 1. 设计目标与技术选型

`services/agent-runtime` 是 Tewio 对 **Pi Agent（`@earendil-works/pi-coding-agent` + `@earendil-works/pi-ai` + `@earendil-works/pi-agent-core`）** 的**轻量事件驱动运行时封装层**，采用 **TypeScript + Node.js 22+（内置 `node:sqlite`）+ Hono** 构建：

1. **进程内 Pi 宿主（零子进程胶水）**：单 Node 进程内通过 `PiHost` 创建 `ModelRuntime` 与会话级 `AgentSession`，无子进程通信或外部 CLI 依赖。
2. **引擎无关协议与归一化点分事件**：`@tewio/protocol` 仅依赖 `zod`（零引擎依赖）。`PiEventMapper` 将 Pi `AgentSessionEvent` 实时归一化为点分 `<domain>.<subject>.<action>` 事件（`session.execution.*`、`session.step.*`、`session.reasoning.*`、`session.text.*`、`session.tool.*`、`session.compaction.*`、`session.retry.*`、`interaction.*`），SSE 包裹 `{ runId, seq, event: AgentEvent }` 支持 `Last-Event-ID` 断点续传。
3. **SQLite 会话存储和本地配置文件**：
   - 使用 Node 内置 `node:sqlite`（`DatabaseSync` + WAL）持久化会话元数据 `sessions` 与 Pi 会话树条目 `session_entries`；
   - `models.json` 是模型配置的唯一来源。内置模型局部修改使用 `modelOverrides`，新增模型使用 `models`；未填写的参数由 Pi 决定。优先保留原生推理档位映射。`auth.json` 单独保存明文凭据，不提供加密。两份文件独立原子替换，不提供跨文件事务；部分写入失败时检查文件后重新加载。
   - 通过 `SessionManager.inMemory(cwd, { id }, fileEntries)` + 公开的 `getEntryCount()`、`getEntries()` 读取新增条目，按会话串行批量持久化；
   - `~/.tewio/settings.json` 保留为 Tewio 自身本地偏好（`default_model`、`skills`）。
4. **统一 HITL 交互门（`InteractionGate`）**：
   - 统一采用 `interaction.requested` / `interaction.replied` / `interaction.cancelled` 事件与 `/sessions/:id/interactions/:interactionId/reply|cancel` 路由，按 `kind: 'question' | 'permission'` 区分；
   - 当前端到端接入内置 Pi 工具 `ask_user_question`（`kind: 'question'`）；`kind: 'permission'` 已在协议与门控类型中预留，待后续权限审批接入。
5. **云端启用前的已知风险**。显式 endpoint 使用独立内存凭据库。内置供应商仍可能读取宿主环境变量，上游错误回显的密钥可能进入 SSE 及会话条目。正式启用前需限制凭据来源并对错误脱敏。当前权限接口仅预留，工具执行尚无审批。

---

## 2. 模块结构与分层

```text
main / runtime（组装根）
        │
       http ──→ services ──→ engine / storage / extensions ──→ shared
```

```text
services/agent-runtime/
├── package.json
├── scripts/build.ts                     # esbuild 单文件打包 dist/main.js，并复制已注册的内置 Skill 到 dist/skills/
├── src/
│   ├── main.ts                          # 进程入口：loadConfig → createRuntime().start() → @hono/node-server、优雅退出
│   ├── config.ts                        # 进程配置：MODE=local|cloud、HOST/PORT、RUNTIME_AUTH_TOKEN、TEWIO_HOME、CORS
│   ├── runtime.ts                       # 组装根 createRuntime()：初始化 TewioSqliteDb、存储、PiHost、服务并完成接线
│   │
│   ├── http/                            # 传输层：CORS、Bearer 鉴权、请求解析与错误映射
│   │   ├── app.ts                       # createHttpApp()；/settings、/providers 仅本地模式挂载
│   │   ├── middleware.ts                # Bearer 鉴权、CORS、领域错误 → 400/404/409、Zod → 422
│   │   ├── request.ts                   # JSON body / 查询参数解析
│   │   └── routes/                      # sessions / providers / settings / skills
│   │
│   ├── services/                        # 用例层：编排 engine + storage + extensions + clients
│   │   ├── index.ts                     # 应用服务集合 RuntimeServices
│   │   ├── session-service.ts           # 会话查询/删除、启动运行（并发占坑）、SSE 订阅、steer / follow-up / abort、统一交互回复
│   │   ├── provider-service.ts          # 供应商目录、凭据、自定义模型配置、内置模型覆盖与模型发现参数选择
│   │   ├── settings-service.ts          # ~/.tewio/settings.json（默认模型、技能路径）
│   │   └── skill-service.ts             # 技能发现：workspace > global > configured > builtin，会话注入与 GET /skills 共用
│   │
│   ├── clients/                         # 外部服务客户端
│   │   └── model-discovery.ts           # 兼容服务 /models 出站请求与响应归一化
│   │
│   ├── engine/                          # Pi 适配层：创建 AgentSessionRuntime 与 ModelRuntime
│   │   ├── pi-host.ts                # 创建会话并发布准备完成的模型目录
│   │   ├── pi-models.ts              # Pi 模型、认证与目录转换
│   │   ├── pi-session.ts             # 消息身份、草稿退回、运行和持久化进度
│   │   ├── pi-message-mapper.ts      # 历史消息与实时事件共用数据转换
│   │   ├── pi-event-mapper.ts           # PiEventMapper：Pi AgentSessionEvent → 归一化点分 AgentEvent
│   │   ├── interaction-gate.ts          # InteractionGate：统一 HITL 挂起/唤醒门（支持 abort 自动取消）
│   │   └── session-stream.ts            # SessionStreamHub：有界实时事件缓冲、多订阅 SSE 扇出、Last-Event-ID 重放
│   │
│   ├── extensions/                      # 进程内扩展（扩展写法见 src/extensions/README.md）
│   │   ├── index.ts                     # 汇总内置 ToolDefinition 与 ExtensionFactory
│   │   ├── tools/
│   │   │   ├── index.ts                 # 会话工具工厂与静态工具注册表
│   │   │   └── ask-user-question.ts     # 内置 HITL 工具 ask_user_question
│   │   └── mcp/ skills/ plugins/        # 各类内置扩展注册表与示例
│   │
│   ├── storage/                         # SQLite（tewio.db）与本地 JSON / SKILL.md 存储
│   │   ├── sqlite-db.ts                 # TewioSqliteDb：node:sqlite WAL 连接与表结构初始化
│   │   ├── session-store.ts             # 异步 SessionStore 数据契约
│   │   ├── sqlite-session-store.ts      批量追加原生 JSON 条目及关联的 Tewio 消息 ID
│   │   ├── models-store.ts              # 模型与认证文件读写、手动编辑冲突检测
│   │   ├── paths.ts                     # TewioPaths：一次解析后注入各存储
│   │   ├── json-file.ts                 # JSON 读取与原子写入（POSIX 0600）
│   │   └── settings-store.ts            # ~/.tewio/settings.json 结构校验与读写
│   │
│   └── shared/                          # 无依赖底层
│       ├── errors.ts                    # 领域错误（invalid_input / not_found / state_conflict）
│       ├── provider-protocol.ts         # 供应商配置类型、鉴权头、模态与推理等级归一化
│       └── async.ts                     # SerialLock
└── tests/
    └── e2e/runtime.e2e.test.ts          # 真实 HTTP/SSE + Pi Agent + SQLite tewio.db + Fake OpenAI Server 测试
```

### 本地数据目录

```text
~/.tewio/                 # 可用 TEWIO_HOME 覆盖
├── tewio.db              # SQLite WAL 数据库：sessions、session_entries
├── models.json          # Pi 原生模型配置，允许手动编辑标准 JSON
├── auth.json            # Pi 格式凭据（POSIX 0600）
├── settings.json        # Tewio 专属偏好：default_model、skills（技能路径）
└── skills/              # 用户全局 SKILL.md 目录
```

---

## 3. HTTP + SSE 接口契约

所有契约类型与 Zod 校验定义在共享包 [packages/protocol](../../packages/protocol/src/index.ts) 中。除 `/healthz` 外，全部接口在配置 `RUNTIME_AUTH_TOKEN` 时强制校验 `Authorization: Bearer <token>`。

| 方法与路径 | 说明 |
| :--- | :--- |
| `GET /healthz` | 健康探活（返回 `mode`、`version`、`engine: "pi-coding-agent"`） |
| `GET /sessions` | 会话列表（支持 `workspace_dir`、`limit` 过滤） |
| `GET /sessions/:sessionId` | 查询单个会话摘要 |
| `DELETE /sessions/:sessionId` | 删除空闲会话 |
| `GET /sessions/:sessionId/messages` | 获取会话已持久化的归一化 `SessionMessage[]`（从 SQLite `session_entries` 投影） |
| `GET /sessions/:sessionId/snapshot` | 返回同一游标下的会话摘要、历史及生成中的消息、待交互项、队列及退回草稿 |
| `GET /sessions/:sessionId/stream?run_id=…` | SSE 实时事件流，推送 `{ runId, seq, event: AgentEvent }`，支持 `after_seq` / `Last-Event-ID` 断点续传 |
| `POST /sessions/:sessionId/start` | 启动一轮会话运行（首次自动建表记录，续聊可省略 `workspace_dir`，返回 `202` 和 `runId`） |
| `POST /sessions/:sessionId/steer` | 运行中插话纠偏（调用 `agentSession.steer()`） |
| `POST /sessions/:sessionId/follow-up` | 运行中排队追加消息（调用 `agentSession.followUp()`） |
| `POST /sessions/:sessionId/abort` | 请求中止并取消挂起交互，等待该轮关闭、持久化和终态发布后返回 204 |
| `POST /sessions/:sessionId/interactions/:interactionId/reply` | 统一 HITL 交互回复（支持 `kind: "question"` 及预留的 `kind: "permission"`） |
| `POST /sessions/:sessionId/interactions/:interactionId/cancel` | 取消/跳过挂起交互（可选 `reason`） |
| `GET /skills` | 按 `<workspace>/.agents/skills/` > `~/.tewio/skills/` > 配置路径 > 内置技能 的优先级发现 `SKILL.md` |
| `GET / PUT /settings` | **仅本地模式**：读写 `~/.tewio/settings.json` 中的 `default_model` 与 `skills` |
| `GET /providers` | **仅本地模式**：已加载的 Pi 目录和认证状态。模型 `configured` 为可编辑配置，`native_variants` 为内置模型支持的原生推理档位。 |
| `POST /providers/reload` | **仅本地模式**：显式重读模型和认证文件，返回新目录。无实时监听；失败保留先前目录。存在未加载的外部改动时保存返回 409。 |
| `POST /providers/discover-models` | **仅本地模式**：拉取兼容服务 `/models`；传 `custom_provider_id` 时复用已保存的 Base URL 与密钥 |
| `PUT /providers/custom/:providerId` | **仅本地模式**：新增或更新自定义兼容服务（`api_key` 省略保留 / 传新值轮换 / 传 `null` 清除）。无密钥允许保存和发现；需要认证的模型无有效凭据时启动返回 400。 |
| `DELETE /providers/custom/:providerId` | **仅本地模式**：删除自定义兼容服务并清理其凭据 |
| `PUT /providers/:providerId/models` | **仅本地模式**：为任意供应商新增或覆盖模型（内置供应商只覆写显式携带的字段） |
| `DELETE /providers/:providerId/models?model_id=` | **仅本地模式**：删除自定义模型配置 |
| `POST / DELETE /providers/:providerId/connect` | **仅本地模式**：用 API Key 连接 / 断开内置供应商 |

错误响应统一为 `{ error: { code, message } }`：输入非法 `400`、未鉴权 `401`、资源不存在 `404`、状态冲突 `409`、请求体 Schema 校验失败 `422`；云端模式下 `500` 不回传内部错误信息。

## 4. 会话一致性

- 技能列表与会话注入共用 Pi `loadSkills({ includeDefaults: false, ... })`。Tewio 按工作区、全局、配置路径、内置文件传入来源；Pi 负责递归发现、YAML 解析、去重和诊断。`skillsOverride` 直接传入原生结果。列表按名称排序并返回技能目录和来源；模型使用文件路径，标记 `disable-model-invocation: true` 的技能不进入自动发现提示词，仍可通过 `/skill:name` 展开。
- `thinking_level` 缺省或为 `null` 时由 Pi 选择新会话默认值或恢复历史等级，并按当前模型能力调整。新会话在创建时传入显式等级；续聊先恢复，再用 `session.setThinkingLevel()` 应用显式选择（包括 `off`），变更沿用原生会话条目持久化。
- 打开会话时调用 `snapshot`，获得 `session, messages, runId, seq, pendingInteractions, queue, returned`。空闲时 `runId` 为 null。运行中携带 `run_id` 与 `after_seq` 或 `Last-Event-ID` 订阅增量。每轮从 1 编号，最多保留 4000 条，最多缓存 16 条空闲会话流。游标超出范围或运行身份不符返回 HTTP 409 和 `resync_required`。客户端在游标失效、事件跳号或未收到终态就断流时重新获取快照。
- 消息的 Tewio ID 在生成时确定，与 Pi 原生 entry ID 一起保存。服务端与桌面端共用 `applyTranscriptEvent`，按消息 ID 和内容位置合并增量，工具调用 ID 的作用域是所属助手消息。
- 引擎一次解码历史条目，Pi 会话树和完整时间线共用条目，按 entry ID 关联 Tewio ID。运行中首次快照才投影并缓存历史，与本轮实时增量合并，不用压缩后的模型上下文替代用户历史。`/messages` 仍只读取 SQLite。
- Pi 负责调度。`queued` 确认后 Tewio 记录 ID、通道与原文，`handled` 不入队。Pi 1.10 在每条用户消息开始前通知通道缩短，Tewio 按通道 FIFO 交接 ID，不按文本匹配。快照和 `session.queue.updated` 都优先展示插话。只有实际消费才发布 `session.user.submitted`。中止清空不算消费，结束时 `session.queue.returned` 按提交顺序退回未消费项。Runtime 保留上一轮退回记录直到再次启动或删除，桌面按 ID 去重。草稿不跨进程持久化。
- 新会话通过工作区、模型和引擎初始化校验后才创建。消息、工具回合、压缩和交互边界触发追加检查，运行结束前排空写入。数据库失败发出失败事件并释放占位。
- 中止意图从准备阶段持续到执行结束；Pi 在压缩开始和 prompt 准备完成时再次检查取消。准备阶段取消的输入不进入时间线或后续上下文。不可取消的扩展钩子会延迟返回，已发出的上游请求只能尽力中止。
- 每轮创建一个 `AgentSessionRuntime`，显式绑定扩展。结束时退回未消费的队列，等待原生 `dispose()` 触发异步 `session_shutdown`，追加关闭钩子写入的会话条目后再发布终态。持久化失败仍按运行失败处理。
- 显式 endpoint 使用独立内存 `ModelRuntime`。无 `base_url` 时直接使用内置模型；有 `base_url` 时使用 `registerProvider()` 注册完整定义，密钥通过 `setRuntimeApiKey()` 单独传入。Pi 1.10 注册接口不填充文件默认值，故未指定时使用模型 ID、文本输入、关闭推理、128000 上下文、16384 输出和零成本。刷新不依赖临时文件。
- Tewio 只检查模型文件结构、地址与内联密钥策略，另行校验 `auth.json`。Pi 校验原生模型字段，未编辑的手写字段保留。模型配置变更先校验候选文件，替换后从正式路径重建目录，复查外部修改后再保存凭据并发布。只改凭据时无需候选文件。两个文件独立原子替换，失败保留原内存目录，运行中的会话继续使用原目录。
