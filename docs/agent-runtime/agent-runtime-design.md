# Tewio Agent Runtime 详细设计文档（TypeScript + Hono + Pi Agent + SQLite）

> **文档状态**：已落地（`services/agent-runtime` v0.1.0，基于 `@earendil-works/pi-coding-agent@1.10.0` 进程内宿主 + `node:sqlite` WAL 持久化）
> **关联文档**：[总体架构设计文档](../architecture.md) · [桌面端前端架构设计](../desktop/desktop-frontend-design.md)

---

## 1. 设计目标与技术选型

`services/agent-runtime` 是 Tewio 对 **Pi Agent（`@earendil-works/pi-coding-agent` + `@earendil-works/pi-ai` + `@earendil-works/pi-agent-core`）** 的**轻量事件驱动运行时封装层**，采用 **TypeScript 7 + Node.js 22.19+（内置 `node:sqlite`）+ Hono 5** 构建：

1. **进程内 Pi 宿主（零子进程胶水）**：单 Node 进程内通过 `PiHost` 创建 `ModelRuntime` 与会话级 `AgentSession`，无子进程通信或外部 CLI 依赖。
2. **引擎无关协议与归一化点分事件**：`@tewio/protocol` 仅依赖 `zod`（零引擎依赖）。`PiEventMapper` 将 Pi `AgentSessionEvent` 实时归一化为点分 `<domain>.<subject>.<action>` 事件（`session.execution.*`、`session.step.*`、`session.reasoning.*`、`session.text.*`、`session.tool.*`、`session.compaction.*`、`session.retry.*`、`interaction.*`），SSE 包裹 `{ executionId, seq, event: AgentEvent }` 支持 `Last-Event-ID` 断点续传。
3. **SQLite 会话存储和本地配置文件**：
   - 普通会话使用 Node 内置 `node:sqlite`（`DatabaseSync` + WAL）持久化会话元数据 `sessions` 与 Pi 会话树条目 `session_entries`。临时会话在独立的 `:memory:` 数据库中复用同一套表与事务。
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
       http ──→ services ──→ engine ──→ extensions / storage / clients ──→ shared
```

跨模块依赖只能向下，可以跳层（如 `http → shared`）。同级的 `extensions`、`storage`、`clients` 相互独立。`engine → storage` 只允许类型导入会话和模型存储契约。`main.ts` 和 `runtime.ts` 负责组装，HTTP 层可引用进程配置。`pnpm --filter @tewio/agent-runtime lint` 用 Oxlint 的 `runtime/boundaries` 规则检查这些边界。

下层需要上层实现的能力时，在 `shared/` 定义接口并注入实现。每轮由 `SessionExecutions` 创建独立的 `InteractionGate`，内置工具只依赖 `InteractionRequester`。待答列表和等待状态都来自本轮交互门。

目录树只列模块目录。进程入口 `main.ts` 加载配置、启动 HTTP 服务并处理退出。`runtime.ts` 组装存储、Pi 宿主和用例服务。

```text
services/agent-runtime/
├── scripts/                 # 构建与增量编译，同步内置 Skill
├── src/
│   ├── http/                # 传输、鉴权、错误映射
│   │   └── routes/          # 请求解析、调用用例与 HTTP/SSE 响应
│   ├── services/            # 供应商、设置、技能、插件和 MCP 管理，通过 RuntimeServices 暴露用例
│   │   └── session/         # 会话查询和控制、运行生命周期、配置解析、异步标题
│   ├── engine/              # 单轮交互门、事件缓冲与重放
│   │   └── pi/              # Pi 宿主与模型、资源发现、MCP 传输与工具适配、事件适配、队列交接和会话树增量写入
│   ├── extensions/          # 进程内扩展
│   │   ├── tools/           # 内置工具
│   │   ├── mcp/             # 内置 MCP 服务声明与注册
│   │   ├── skills/          # 内置 Skill 注册及资源
│   │   └── plugins/         # 内置 ExtensionFactory
│   ├── storage/             # SQLite 磁盘与内存会话存储、本地配置文件
│   ├── clients/             # 兼容服务的模型发现
│   └── shared/              # 领域错误、供应商协议归一化、串行锁和跨层契约
└── tests/e2e/               # 按工作流程组织的 HTTP/SSE 场景和独立打包测试
```

### 运行模式与资源来源

`runtime.ts` 只在本地组装供应商、偏好、MCP 和用户插件管理服务。两种模式都允许工作区资源、当前 `TEWIO_HOME` 的全局 Skill、请求指定的 Skill 和随包资源。只有本地模式读取已保存的偏好、MCP 服务、用户插件和全局 Prompt Template。部署云端时，需将全局 Skill 目录视作该运行环境的输入。显式 `endpoint` 和工作目录约束由会话启动用例校验。

### Sidecar 构建产物

开发和发布共用 esbuild 配置。工作区协议以 TypeScript 源码提供，作为构建依赖编入 `dist/main.js`。Runtime 的 `dependencies` 保留为 Node 原生导入，Pi 自行定位 Worker、WASM 和 SDK 资源。

开发时直接使用工作区安装的依赖。发布构建调用 `pnpm deploy --prod`，按工作区锁文件将编译产物和生产依赖部署到 `out/`。部署命令单独指定 hoisted 布局，避免依赖指向开发机的符号链接。独立部署需要同时保留 `out/dist/` 和 `out/node_modules/`。

### 本地数据目录

```text
~/.tewio/                 # 可用 TEWIO_HOME 覆盖
├── tewio.db              # SQLite WAL 数据库：sessions、session_entries
├── models.json          # Pi 原生模型配置，允许手动编辑标准 JSON
├── auth.json            # Pi 格式凭据（POSIX 0600）
├── settings.json        # Tewio 专属偏好：default_model、skills（技能路径）
├── mcp.json             # 本地 MCP 服务、作用范围、环境变量和静态请求头
├── plugins.json         # 按添加顺序保存的插件来源和停用资源标识
├── npm/                 # Pi 包管理器管理的本地 npm 安装根目录
├── prompts/             # 本地模式的全局 Pi 提示词模板
└── skills/              # 用户全局 SKILL.md 目录
```

---

## 3. HTTP + SSE 接口契约

所有契约类型与 Zod 校验定义在共享包 [packages/protocol](../../packages/protocol/src/index.ts) 中。除 `/healthz` 外，全部接口在配置 `RUNTIME_AUTH_TOKEN` 时强制校验 `Authorization: Bearer <token>`。

| 方法与路径 | 说明 |
| :--- | :--- |
| `GET /healthz` | 健康探活（返回 `mode`、`version`、`engine: "pi-coding-agent"`） |
| `GET /sessions` | 普通会话列表（支持 `workspace_dir`、`limit` 过滤） |
| `GET /sessions/:sessionId` | 查询单个会话摘要 |
| `PATCH /sessions/:sessionId` | 手动重命名，接收 `{title}`（去除首尾空白后为 1 至 80 个字符的单行文本），返回更新后的会话摘要。允许运行中改名，取消待生成的标题，不改变列表排序。 |
| `DELETE /sessions/:sessionId` | 普通会话需空闲才可删除。丢弃临时会话时中止其执行并等待收尾。 |
| `POST /sessions/:sessionId/fork` | 接受 `{kind?, message_id?, initial_message?}`。`kind` 默认为 `normal`，可选 `ephemeral`。指定回复时包含该条回复，省略时复制至当前叶子。成功返回 `201` 和含 `kind` 的 `SessionSummary`。 |
| `GET /sessions/:sessionId/messages` | 获取会话已持久化的归一化 `SessionMessage[]`（从 SQLite `session_entries` 投影） |
| `GET /sessions/:sessionId/snapshot` | 返回同一游标下的会话摘要、历史及生成中的消息、待交互项、队列及退回草稿 |
| `GET /sessions/:sessionId/stream?execution_id=…` | SSE 实时事件流，推送 `{ executionId, seq, event: AgentEvent }`，支持 `after_seq` / `Last-Event-ID` 断点续传 |
| `POST /sessions/:sessionId/start` | 启动一次会话执行（首次自动建表记录，续聊可省略 `workspace_dir`，返回 `202` 和 `executionId`） |
| `POST /sessions/:sessionId/steer` | 运行中插话纠偏（调用 `agentSession.steer()`） |
| `POST /sessions/:sessionId/follow-up` | 运行中排队追加消息（调用 `agentSession.followUp()`） |
| `POST /sessions/:sessionId/queue` | 暂存可管理的待发消息，请求体与 `follow-up` 相同，接受后返回 204 |
| `POST /sessions/:sessionId/queue/:messageId/steer` | 将选中的待发消息交给 Pi 引导，保留消息 ID，返回 204 |
| `POST /sessions/:sessionId/queue/:messageId/withdraw` | 取回待发消息用于编辑，返回含原文和原图的 `QueuedMessage` |
| `DELETE /sessions/:sessionId/queue/:messageId` | 删除未投递的待发消息，返回 204 |
| `POST /sessions/:sessionId/abort` | 请求中止并取消挂起交互，等待该轮关闭、持久化和终态发布后返回 204 |
| `POST /sessions/:sessionId/interactions/:interactionId/reply` | 统一 HITL 交互回复（支持 `kind: "question"` 及预留的 `kind: "permission"`） |
| `POST /sessions/:sessionId/interactions/:interactionId/cancel` | 取消/跳过挂起交互（可选 `reason`） |
| `GET /commands?workspace_dir=…` | 列出工作区可用的斜杠命令。未选择工作区时只加载非工作区来源。运行中改用 `GET /commands?session_id=…` 获取本轮实际可用命令。 |
| `GET /skills?workspace_dir=…` | 返回指定工作区所有来源合并、按名称去重的技能；未选工作区时略过工作区来源 |
| `GET /mcp` | 仅本地，必须鉴权。返回服务配置和最近一次手动检测结果，凭据值全部替换为 `null` |
| `POST /mcp` / `PUT /mcp/:id` | 仅本地，必须鉴权。新增或整项替换配置，分别返回 201 或 200 和脱敏后的服务。不会启动命令或连接远端 |
| `DELETE /mcp/:id` | 仅本地，必须鉴权。删除配置及检测结果，返回 204 |
| `POST /mcp/test` | 仅本地，必须鉴权。传 `id` 测试已保存的服务，传 `config` 测试未保存的草稿。编辑草稿可同时带原 `id`。连接和工具发现结束后立即关闭客户端 |
| `GET /plugins` | **仅本地**：内置插件与用户包的完整资源清单、启用状态或解析错误 |
| `POST /plugins` | **仅本地，必须鉴权**：`{kind: 'npm' 或 'local', source}`，安装后默认全部启用，返回 201 和 `{id}` |
| `PUT /plugins/:id` | **仅本地，必须鉴权**：`{disabled: string[]}`，替换用户包内停用资源集合，返回 204 |
| `DELETE /plugins/:id` | **仅本地，必须鉴权**：卸载 npm 包或移除本地路径引用，返回 204 |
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

### MCP 服务与执行范围

`McpService` 将用户服务按稳定 ID 存在 `mcp.json`，本地文件原子替换。环境变量和请求头以明文保存，非 Windows 系统的文件权限为 `0600`。只在这两个字段传递密钥。读取时仅返回键名，更新时同名字段传 `null` 保留、传字符串替换、移除键清空。修改地址、启动命令、参数或工作目录后必须重新填写或移除原凭据。服务名遵循 Pi 命名规则，短横线和下划线共享工具命名空间。

`workspace_dirs` 为 `null` 表示所有项目，否则为非空绝对路径列表。每次 Execution 开始时按会话工作区与开关筛选一次，将快照传给 Pi 的 `loadConfig`。普通会话、Fork 和临时会话共用这条路径。当前执行的插话和排队消息沿用原连接。执行结束由 Pi 关闭连接。后续执行重新发现工具，不依赖管理页记录。

本地 stdio 测试需要一个有效项目目录，范围内只有一个项目时自动选取。检测只握手和发现工具，结果区分连接成功、认证失败和其他失败。Runtime 在内存里按服务保留最近一次手动检测的时间、项目与工具名称和描述。新检测会替换旧请求的记录，更新或删除服务后清除记录。草稿检测只返回给请求方。

## 4. 会话一致性

同一会话（Session）可以先后执行多次。一次执行（Execution）由 `/start` 启动，直到成功、失败或中止，可以包含多个 Pi Turn。插话和追加消息沿用当前的 `executionId`，下一次启动会分配新的标识。

`SessionService` 负责查询和控制，`SessionExecutions` 在第一次等待前为会话占位。准备期间的控制请求等待本次启动结果，成功后使用同一轮的 Pi 会话、交互门和事件流。准备失败会释放占位。执行结束时先退回未消费的输入，等扩展关闭和最后一批写入完成，再记录并发布终态、释放占位。`SessionTitles` 的后台任务可以跨轮完成，手动改名或删除会取消任务。

- `start`、`steer` 和 `follow-up` 可携带 `images: [{ mimeType, data }]`，`data` 为纯 Base64。有图片时文本可以是空字符串。每条最多 4 张 PNG、JPEG、WebP 或 GIF，单张原图最多 12 MiB。接受前检查模型和命令是否支持图片。Pi 负责按实际模型限制缩放，处理后的图片进入会话历史和提交事件。队列更新仅含图片数量，未消费消息退回时附原图。
- 纯图片开场的会话使用“图片”作为标题，省去标题请求。有文字的新会话先用首条输入截取临时标题。首次提交后并行调用当前模型生成标题，独立请求关闭思考，不带工具或历史，不阻塞本轮终态。生成期间会话摘要带 `title_pending: true`，桌面端继续刷新列表。结果只替换 SQLite 中未变更的临时标题，不改变排序或向已关闭的 Pi 会话树追加条目；失败、超时或中止保留原标题，续聊不重试。

- 技能列表与会话注入共用 Pi `loadSkills({ includeDefaults: false, ... })`。Tewio 按工作区、全局、配置路径、已启用的插件包技能（按添加顺序）、内置文件传入来源；请求中的 `skills` 只替换配置路径。Pi 负责递归发现、YAML 解析、去重和诊断。`skillsOverride` 直接传入原生结果。列表按名称排序并返回技能目录和来源；模型使用文件路径，标记 `disable-model-invocation: true` 的技能不进入自动发现提示词，仍可通过 `/skill:name` 展开。
- 命令目录使用与会话相同的 Pi ResourceLoader。空闲时加载已启用的 ExtensionFactory 并从 ExtensionRunner 读取注册名，无需配置模型，不创建持久化会话。运行中读取当前实例，沿用本轮设置。提示词模板按工作区 `.pi/prompts/`、本地 `~/.tewio/prompts/`、已启用的插件包顺序加载。Pi 负责解析模板、参数替换及同名扩展调用名的分配。
- `/compact [摘要要求]` 调用 Pi 的 `AgentSession.compact()`，走现有压缩事件和持久化流程。新会话返回 400，运行中隐藏该命令并拒绝排队（409），避免 Pi 先中止当前轮。Extension 命令由 `prompt()` 立即处理。技能和模板通过 Pi 的 `prompt()`、`steer()` 或 `followUp()` 展开，未匹配的输入保留原文。
- 接受输入时按本轮命令目录确定 `commandSource`。排队、`session.user.submitted` 和历史消息的 `text` 保留命令原文和参数。持久化时把调用信息作为 `tewioCommand` 写入对应条目，Pi 的消息内容保留展开后的提示词供模型续聊。已有的原生 Skill 块由 Pi 的 `parseSkillBlock()` 还原调用。
- 仅本地组装插件服务。每轮开始一次性获取本轮扩展入口、技能与模板路径，管理操作和资源快照串行化。已有运行（含准备中）时拒绝 npm 安装、卸载；启停不改变当前轮。包清单解析和会话启动只解析本地路径，不联网补装。加载失败终止本轮并指出插件入口，异常包仍可在管理页移除。
- `thinking_level` 缺省或为 `null` 时由 Pi 选择新会话默认值或恢复历史等级，并按当前模型能力调整。新会话在创建时传入显式等级；续聊先恢复，再用 `session.setThinkingLevel()` 应用显式选择（包括 `off`），变更沿用原生会话条目持久化。
- 打开会话时调用 `snapshot`，获得 `session, messages, executionId, seq, pendingInteractions, queue, returned`。空闲时 `executionId` 为 null。运行中携带 `execution_id` 与 `after_seq` 或 `Last-Event-ID` 订阅增量。每次执行的 `seq` 从 1 开始，最多保留 4000 条，最多缓存 16 条空闲会话流。游标超出范围或执行标识不符返回 HTTP 409 和 `resync_required`。客户端在游标失效、事件跳号或未收到终态就断流时重新获取快照。
- 消息的 Tewio ID 在生成时确定，与 Pi 原生 entry ID 一起保存。服务端与桌面端共用 `applyTranscriptEvent`，按消息 ID 和内容位置合并增量，工具调用 ID 的作用域是所属助手消息。
- 分支创建与源会话的启动、删除互斥。已有执行时仍可按 `message_id` 复制已提交的完整助手回复，未指定消息时返回 409。按 Tewio 消息 ID 查找已存储的 Pi 条目，找不到返回 404，用户消息、工具调用中间步骤或未完成的回复返回 400。
- Runtime 从 SQLite 恢复独立的内存 `SessionManager`，用 `createBranchedSession()` 生成新会话头和目标路径，按保留的 entry ID 关联消息 ID 和命令原文。新会话和历史副本在同一事务中写入，普通分支的标题为 `[fork]` 紧接源标题，临时分支沿用源标题。创建时间与排序时间取本次创建时间。分支与原会话共用工作目录，历史和后续写入彼此独立。创建时不发起模型请求，新会话处于 `idle`，不继承源会话的执行、游标、队列、草稿或等待中的交互。
- Runtime 通过临时 ID 的 `ephemeral.` 前缀路由到内存库。临时会话可以跨多次 Execution 续聊，列表只读普通库。删除或 Runtime 退出后，旧临时 ID 再次调用 `/start` 返回 404，防止内容误写磁盘。对临时会话发起普通 Fork 可以显式保存完整历史。
- 临时分支可选传 `initial_message`。Runtime 保留它直到 Pi 首次构造含新用户问题的模型请求，通过 `context` 在问题前插入一条用户消息。初始化失败不会提前消费。它不会写入历史、快照或 SSE，后续模型调用也不会自动附加。会话类型本身不改变工具权限。
- 引擎一次解码历史条目，Pi 会话树和完整时间线共用条目，按 entry ID 关联 Tewio ID。运行中首次快照才投影并缓存历史，与本轮实时增量合并，不用压缩后的模型上下文替代用户历史。`/messages` 仍只读取 SQLite。
- `/queue` 将普通输入按提交顺序暂存在本轮 Runtime。快照和 `session.queue.updated` 中的 `state: pending` 表示可按 ID 引导、取回或删除。Extension 命令仍立即执行。Pi 正常触发 `agent_before_settle` 且无其他待处理消息或续跑请求时，Runtime 调用 `followUp()` 交出队首。输入钩子返回 `handled` 时移除该项并继续尝试下一条。手动引导使用 `steer()`，与自动投递和其他操作共用串行锁。已交给 Pi 或已移除的消息拒绝修改，返回 409。
- `/steer` 和 `/follow-up` 直接交给 Pi。Pi 确认入队的消息标为 `state: queued`，只读，插话优先，同通道按实际入队顺序展示。Pi 1.10 在每条用户消息开始前通知通道缩短，Tewio 按通道 FIFO 交接 ID，不按文本匹配。只有实际消费才发布 `session.user.submitted`。中止清空不算消费，结束时 `session.queue.returned` 按原始提交顺序退回两个阶段的未消费项。Runtime 保留上一轮退回记录直到再次启动或删除，桌面按 ID 去重。草稿不跨进程持久化。
- 新会话通过工作区、模型和引擎初始化校验后才创建。消息、工具回合、压缩和交互边界触发追加检查，运行结束前排空写入。数据库失败发出失败事件并释放占位。
- 中止意图从准备阶段持续到执行结束；Pi 在压缩开始和 prompt 准备完成时再次检查取消。准备阶段取消的输入不进入时间线或后续上下文。不可取消的扩展钩子会延迟返回，已发出的上游请求只能尽力中止。
- 每轮创建一个 `AgentSessionRuntime`，显式绑定扩展。结束时退回未消费的队列，等待原生 `dispose()` 触发异步 `session_shutdown`，追加关闭钩子写入的会话条目后再发布终态。持久化失败仍按运行失败处理。
- 显式 endpoint 使用独立内存 `ModelRuntime`。无 `base_url` 时直接使用内置模型；有 `base_url` 时使用 `registerProvider()` 注册完整定义，密钥通过 `setRuntimeApiKey()` 单独传入。Pi 1.10 注册接口不填充文件默认值，故未指定时使用模型 ID、文本输入、关闭推理、128000 上下文、16384 输出和零成本。刷新不依赖临时文件。
- Tewio 只检查模型文件结构、地址与内联密钥策略，另行校验 `auth.json`。Pi 校验原生模型字段，未编辑的手写字段保留。模型配置变更先校验候选文件，替换后从正式路径重建目录，复查外部修改后再保存凭据并发布。只改凭据时无需候选文件。两个文件独立原子替换，失败保留原内存目录，运行中的会话继续使用原目录。
