# `extensions/` 扩展指南（Tool / MCP / Skill / Extension）

本目录存放注入进程内 **Pi Agent（`@earendil-works/pi-coding-agent`）** 的全部 Tewio 扩展。整体分层见 [`../../README.md`](../../README.md)。

## 1. 目录结构

```text
services/agent-runtime/src/extensions/
├── index.ts                    # createSessionBuiltinTools() 与 createBuiltinExtensions() 汇总入口
├── plugins/
│   ├── index.ts                # 内置 Pi ExtensionFactory 注册表（BUILTIN_EXTENSIONS）
│   └── custom-plugin.ts        # 示例：Pi ExtensionFactory 钩子扩展（默认不启用）
├── tools/
│   ├── index.ts                # 会话工具工厂与静态工具注册表（BUILTIN_TOOLS）
│   ├── ask-user-question.ts    # 内置 HITL 工具 ask_user_question（接入 InteractionGate）
│   └── custom-tool.ts          # 示例：@earendil-works/pi-schema 强类型工具（默认不启用）
├── mcp/
│   ├── index.ts                # 内置 MCP 配置注册表（BUILTIN_MCPS）
│   └── custom-mcp.ts           # 示例：MCP Server 声明式配置（默认不启用）
└── skills/
    ├── index.ts                # 随包内置 Skill 注册表（BUILTIN_SKILL_NAMES）与路径解析
    └── custom-skill/
        └── SKILL.md            # 示例：标准内置技能（默认不启用）
```

> 所有 `custom-*` 文件均为写法参考，默认**不会**在生产运行时启用，也不会被打包进 `dist/skills/`。

---

## 2. 底层工作原理

每次运行启动时，`SessionService` 调用 `PiHost.createSessionForRun()` 获取 `PiSession`。`PiHost` 在创建原生 `AgentSession` 时注入以下资源：

1. **自定义工具（`customTools`）**：由 `createSessionBuiltinTools(interactionGate, sessionId)` 返回，默认包含内置 HITL 工具 `ask_user_question` 及 `BUILTIN_TOOLS`。
2. **生命周期扩展（`extensionFactories`）**：由 `createBuiltinExtensions()` 返回，直接传入 Pi `DefaultResourceLoader({ extensionFactories })`，可挂载 `tool_call`、`tool_result`、`context` 等 Pi 生命周期钩子。
3. **技能（`skills`）**：`SkillService.discover()` 按 `workspace (.agents/skills)` > `global (~/.tewio/skills)` > `configured` > `package` > `builtin (BUILTIN_SKILL_NAMES)` 优先级扫描去重，通过 `DefaultResourceLoader({ skillsOverride })` 注入会话。
4. **提示词模板**：通过 `additionalPromptTemplatePaths` 依次加载工作区 `.pi/prompts/`、本地 `~/.tewio/prompts/` 和启用的插件模板。同名模板优先使用前面的来源。

### 添加斜杠命令

需要参数替换时，创建 Markdown 模板即可。例如在工作区保存 `.pi/prompts/explain.md`，输入 `/explain "src/main.ts"` 时，Pi 会把 `$1` 替换为第一个参数。

```markdown
---
description: 解释文件的职责
---
请解释 $1 的职责和主要调用方。
```

需要执行逻辑时，在 ExtensionFactory 内使用 `pi.registerCommand(name, { description, handler })`。输入框联想会加载已启用的工厂以读取注册表，请把有副作用的操作放到 handler 或会话钩子里。技能可通过 `/skill:名称` 调用。Tewio 保留 `/compact` 用于手动压缩会话。

### 安装用户插件（仅本地）

在桌面端「插件 → 添加插件」中粘贴 [Pi 市场](https://pi.dev/packages) 的 `pi install npm:包名`、`npm:包名`、裸包名或 `@scope/包名@1.2.3`。本机需有可执行的 npm。也可选择默认导出扩展工厂的 `.ts` / `.js` 文件或 Pi 包目录，本地依赖需事先安装。不会执行粘贴的命令文本。

安装过程和扩展都可执行本机代码，只添加可信来源。插件不是沙箱，Pi 终端专属 UI 不会映射到桌面。不自动导入主题。管理接口的写入操作必须启用 Bearer 鉴权，桌面托管的 Runtime 已自动配置。

Pi `DefaultPackageManager` 将 npm 包安装到 Tewio 数据目录下的 `npm/`，本地来源仅引用原路径。`plugins.json` 记录来源和停用的相对资源标识。按包安装、移除，包内扩展、技能和提示词模板可分别启停。`noExtensions: true` 禁止默认扫描加载，只把选中的本地扩展入口传给 `additionalExtensionPaths`。变更从下一轮生效。

### 内置 Skill 打包与路径定位

`services/agent-runtime` 使用 `esbuild` 编译 Runtime 与协议，使用 `pnpm deploy --prod` 分发 Pi 等生产依赖。构建时依据 `BUILTIN_SKILL_NAMES` 仅将已注册的技能目录复制到 `dist/skills/`。

| 运行形态 | 入口文件 | `resolveBuiltinSkillsDir()` 命中目录 |
| :--- | :--- | :--- |
| 独立源码调试和测试（`tsx` / `vitest`） | `src/main.ts` | `services/agent-runtime/src/extensions/skills/` |
| 桌面开发、预览及云端容器 | `dist/main.js` | `services/agent-runtime/dist/skills/` |
| Electron 安装包（`extraResources`） | `<app>/resources/runtime/main.js` | `<app>/resources/runtime/skills/` |

---

## 3. 如何新增扩展

### 3.1 新增内置 Tool（`tools/`）

1. 参考 `tools/custom-tool.ts`，使用 `@earendil-works/pi-schema`（`obj` / `str` / `opt` 等）声明 `ToolDefinition`：
   ```ts
   import type { ToolDefinition } from '@earendil-works/pi-coding-agent'
   import { obj, str, type Static } from '@earendil-works/pi-schema'

   const Params = obj({ query: str({ description: 'Search keyword' }) })

   export const myTool: ToolDefinition<any> = {
       name: 'tewio_my_tool',
       label: 'My Tool',
       description: 'Describe clearly when and how the model should call this tool.',
       parameters: Params as any,
       async execute(_toolCallId, params: Static<typeof Params>) {
           return { content: [{ type: 'text', text: `Result for ${params.query}` }], details: undefined }
       }
   }
   ```
2. 在 `tools/index.ts` 注册工具。无会话依赖的工具直接加入 `BUILTIN_TOOLS`；需要 `InteractionGate` 或 `sessionId` 的工具参考 `tools/ask-user-question.ts`，在 `createSessionBuiltinTools()` 中按会话创建。

### 3.2 新增内置 Skill（`skills/`）

1. 在 `skills/<skill-name>/SKILL.md` 编写 frontmatter 与正文。
2. 在 `skills/index.ts` 将 `<skill-name>` 加入 `BUILTIN_SKILL_NAMES`。

### 3.3 新增 Pi 生命周期扩展（`plugins/`）

1. 参考 `plugins/custom-plugin.ts`，导出 `ExtensionFactory`（`(pi) => { pi.on('tool_call', ...) }`）。
2. 在 `plugins/index.ts` 将 `{ id, name, description, factory }` 加入 `BUILTIN_EXTENSIONS`。`id` 保持稳定；工厂用于运行时注入，其余字段供内置插件列表展示。

---

## 4. 验证命令

```bash
pnpm --filter @tewio/agent-runtime typecheck
pnpm --filter @tewio/agent-runtime build
pnpm --filter @tewio/agent-runtime test
```
