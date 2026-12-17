# `@tewio/agent-runtime`

内嵌 **Pi Agent（`@earendil-works/pi-coding-agent`）** 与 **SQLite（`node:sqlite`）** 的 Agent 运行时，对桌面端 / 云端暴露 HTTP + SSE 接口。

## 分层

```text
src/
├── main.ts            进程入口：读取配置 → createRuntime() → 启动 HTTP → 信号处理
├── config.ts          进程配置（命令行参数 / 环境变量）
├── runtime.ts         组装根：创建 SQLite 数据库、存储、引擎、服务并完成依赖接线
│
├── http/              传输层：CORS、鉴权、请求解析、领域错误 → HTTP 状态码
│   ├── app.ts         createHttpApp()；/settings、/providers、/plugins 仅本地模式挂载
│   ├── middleware.ts
│   ├── request.ts
│   └── routes/        sessions / providers / settings / skills / plugins
│
├── services/          用例层：编排 engine + storage + extensions + clients
│   ├── index.ts              应用服务集合 RuntimeServices
│   ├── session-service.ts    会话查询、运行、SSE 订阅、steer / follow-up / abort、统一 HITL 交互回复
│   ├── provider-service.ts   供应商目录、凭据、自定义模型配置、内置模型覆盖与模型发现参数选择
│   ├── settings-service.ts   ~/.tewio/settings.json 偏好
│   └── skill-service.ts      技能发现（会话注入与 GET /skills 共用）
│
├── clients/           外部服务客户端
│   └── model-discovery.ts    兼容服务 /models 出站请求与响应归一化
│
├── engine/            Pi 适配层：创建 AgentSessionRuntime 与 ModelRuntime
│   ├── pi-host.ts                # 创建会话并发布准备完成的模型目录
│   ├── pi-models.ts              # Pi 模型、认证与目录转换
│   ├── pi-session.ts             # Pi 队列的消息身份、草稿退回、运行和持久化进度
│   ├── pi-message-mapper.ts      # 历史消息与实时事件共用数据转换
│   ├── pi-event-mapper.ts    Pi AgentSessionEvent → 归一化点分 AgentEvent（session.*）
│   ├── interaction-gate.ts   统一 HITL 交互门（AskUserQuestion 已接入，permission 已预留）
│   └── session-stream.ts     会话事件缓冲与 SSE 断线重放
│
├── extensions/        Pi 进程内扩展：内置 ask_user_question 工具与 Tool / MCP / Skill / ExtensionFactory
│                      （扩展写法见 src/extensions/README.md）
│
├── storage/           ~/.tewio/tewio.db (SQLite WAL) 与 ~/.tewio/settings.json / skills 读写
│   ├── sqlite-db.ts          TewioSqliteDb：WAL 连接与 Schema 初始化
│   ├── session-store.ts      异步 SessionStore 数据契约
│   ├── sqlite-session-store.ts      批量追加原生 JSON 条目及关联的 Tewio 消息 ID
│   ├── models-store.ts       模型配置安全检查、凭据校验、文件冲突检测与原子替换
│   ├── paths.ts              TewioPaths（一次解析、注入各存储）
│   ├── json-file.ts          JSON 读取与原子写入
│   └── settings-store.ts     ~/.tewio/settings.json 偏好存储
│
└── shared/            无依赖底层：领域错误、协议映射、串行锁
```

## 依赖规则

```text
main / runtime (组装根)
        │
       http ──→ services ──→ engine / storage / extensions ──→ shared
```

- 只能向下依赖；任何层都不 import `http/`。
- `shared/` 不依赖任何其他目录。领域错误（`shared/errors.ts`）只表达失败类别，HTTP 状态码映射在 `http/middleware.ts`。
- `engine/`、`storage/`、`extensions/` 彼此保持低耦合。
- local / cloud 模式差异集中在：路由挂载（`http/app.ts`）、Cloud 强制显式 `endpoint` + 纯内存 `ModelRuntime`/`InMemoryCredentialStore`（`SessionService` + `PiHost`）。

## 运行边界

- Pi 负责插话和追加消息的调度。Tewio 只为确认入队的输入保留 ID、通道和原文；未消费的草稿按提交顺序退回。
- 续聊时每个历史条目只解码一次。首次运行中快照按需生成并缓存完整历史时间线，再合并实时增量；`/messages` 只返回已落库的历史。
- `models.json` 的模型字段由 Pi 校验。Tewio 检查地址和密钥策略；候选文件通过校验后，从正式路径重建并发布目录，供后续刷新使用。
- `GET /skills` 和会话注入共用 Pi `loadSkills()`，按工作区、全局、配置、已启用插件包、内置的顺序合并。列表返回目录，Pi 使用实际文件路径。声明 `disable-model-invocation: true` 的技能仅支持显式 `/skill:name` 调用。
- 仅本地支持[用户插件管理](src/extensions/README.md)，修改插件必须鉴权。使用本机 npm 或直接引用本地路径，插件来源与停用资源独立保存于 `plugins.json`。
- `thinking_level` 省略或为 `null` 时，新会话使用 Pi 默认等级，续聊恢复历史等级。显式选择（包括 `off`）由 Pi 适配模型能力并记录在会话树中。
- 桌面端先读 `GET /sessions/:id/snapshot`，再通过 `run_id` 和 `Last-Event-ID` 增量订阅。详见[会话一致性](../../docs/agent-runtime/agent-runtime-design.md)。
- `POST /sessions/:id/abort` 返回 204 前会等待本轮结束、异步扩展关闭和最终持久化。无法取消的准备钩子需要先返回；已发出的请求只能尽力中止。
- 每轮由 Pi `AgentSessionRuntime` 负责关闭扩展。显式 endpoint 使用独立内存目录和凭据，带 `base_url` 时通过 `registerProvider()` 注册模型，不创建临时配置文件。
- 本地 API Key 明文保存在 `auth.json`。云端启用前还需处理环境凭据回退和上游错误回显。权限审批目前只保留接口。
- `pnpm build:runtime` 将 Runtime 与工作区协议编译到 `dist/`，再按锁文件生成独立的 `out/`。单独部署时一起复制 `out/dist/` 与 `out/node_modules/`，运行 `node dist/main.js`。Pi 使用原生 Node 模块解析加载 Worker 和 WASM。CodeMode 沿用 Pi SDK 的按需启用方式，由 Plugin 调用 `createCodemodeExtension()` 注册并通过 `setActiveTools()` 激活。

## 常用命令（仓库根目录）

```bash
pnpm --filter @tewio/agent-runtime typecheck
pnpm --filter @tewio/agent-runtime build
pnpm --filter @tewio/agent-runtime test
```
