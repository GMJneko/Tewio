# Tewio 桌面端前端设计与开发规范

> **文档状态**：v3.0（规范版）。本文是 `apps/desktop` 的**唯一设计与代码规范来源**；现有代码与本文冲突时，以本文为准，并在改动相关代码时顺手修正。  
> **关联文档**：[总体架构](../architecture.md) · [Agent Runtime 设计](../agent-runtime/agent-runtime-design.md)  
> **适用范围**：`apps/desktop`（Electron Main / Preload / Renderer）

文中标注 **【整改】** 的条目表示现有实现不符合规范，需要按本文写法迁移。

---

## 1. 定位与原则

`apps/desktop` 是 Tewio AI Agent 工作台的桌面客户端：左侧会话/项目导航，中间流式对话画布，右侧上下文抽屉。界面要求**克制、低噪音、信息密度适中**，不做 IDE 式堆砌，也不做后台管理风。

工程原则：

1. **分层单向依赖**：`app > shell / features > stores > sdk > @tewio/protocol`，只能依赖更低的层，可以跳层；`ui` 与 `shared` 是谁都能用的叶子层；禁止反向依赖（见 §5.2）。
2. **派生优先**：会话状态、思考时长、工具聚合计数等全部由运行时事件推导，不维护可推导的冗余布尔标志。
3. **静态注册式扩展**：页面、抽屉 Widget、工具卡片通过编译期注册表扩展；不引入微前端、远程 JS 加载或全局事件总线。
4. **Renderer 零特权**：Renderer 不接触 Node / 文件系统 / 子进程，本地能力一律经 Preload 白名单桥接。
5. **规则可执行**：能用 ESLint / TypeScript 检查的约束必须落到配置里，不靠口头约定（见 §9）。

---

## 2. 技术栈

| 能力 | 选型 | 约束 |
| :--- | :--- | :--- |
| 壳与构建 | Electron 44 + electron-vite + Vite | 三入口：`src/main`、`src/preload`、`src/renderer` |
| UI | React 19 + TypeScript 5.9（strict） | 只写函数组件，不写 class 组件 |
| 样式 | Tailwind CSS v4（`@tailwindcss/vite`） + CSS 变量 Token | 不引入 CSS-in-JS / CSS Modules |
| 交互原语 | Radix UI Primitives | 弹窗、菜单、Tooltip、折叠统一基于 Radix，不手写焦点管理 |
| 图标 | lucide-react | 统一 `size={16} strokeWidth={1.6}`，特殊尺寸走 `ui/Icon` 封装 |
| 状态 | Zustand 5 | 按领域拆 store（§6） |
| Markdown | react-markdown + remark-gfm + remark-math + rehype-katex + rehype-highlight | 只在 `ui/markdown` 内使用 |
| Runtime 协议类型 | `@tewio/protocol`（workspace 包） | 桌面与 TypeScript Runtime 直接共享类型与常量，不走代码生成 |
| 测试 | Vitest；E2E 使用 Playwright（Electron） | 见 §10 |

新增依赖前先确认现有依赖能不能解决；重型库（Monaco、Ant Design、MUI 等）不予引入。

---

## 3. 界面设计规范

### 3.1 布局

以下是当前本地工作台的布局。「新建任务」实际打开空白会话，不创建组织任务。接入组织协作时，按[总体架构 §4.1](../architecture.md#41-从新建会话选择任务)区分「新建会话」和「创建任务」，前者可选关联已有任务。

```text
┌──────────────┬──────────────────────────────────┬──────────────┐
│ Sidebar      │ TopBar（会话标题 / 打开位置 / 抽屉开关）│              │
│ 新建任务      ├──────────────────────────────────┤ Inspector    │
│ Skill        │                                  │ floating：   │
│ MCP          │   Conversation / EmptyWelcome     │ 悬浮白卡     │
│ 插件         │                                  │              │
│ 项目 ▾       │                                  │ panel：      │
│ 最近 ▾       │   ┌ Composer ───────────────────┐ │ 停靠面板 +   │
│              │   └─────────────────────────────┘ │ 详情视图     │
│ 空间 · 设置   │                                  │              │
└──────────────┴──────────────────────────────────┴──────────────┘
```

| 区域 | 规范 |
| :--- | :--- |
| Sidebar | 可折叠、可拖拽调宽（有最小/最大值，宽度持久化）。本地一级入口为 **新建任务 / Skill / MCP / 插件**；下方是 `项目` 分组树和 `最近` 会话；左下角放空间卡与设置入口；通知铃铛放在侧栏底部右侧，有未读消息时显示红点。 |
| 主画布 | 内容区最大宽度 `768px` 居中；空态页居中展示品牌标语 + Composer + 项目目录胶囊。 |
| Inspector | 保留 `closed / floating / panel` 互斥和宽度动画。悬浮概览展示状态，右侧栏显示当前会话的标签。点击「＋」选择浏览器、工作区或 Diff，无标签时展开显示同一组入口。标签可用中键关闭，溢出时支持方向按钮和滚轮横向滚动。收起保留标签，关闭当前会话面板的末页才自动收起。 |
| 标题栏 | macOS 用 `hiddenInset` 融合标题栏，可拖拽区域显式声明 `app-region: drag`，交互控件设为 `no-drag`。 |

### 3.2 对话交互

| 行为 | 规范 |
| :--- | :--- |
| 用户消息 | 右对齐，背景 `--bg-subtle` 的气泡。 |
| 任务启动 | 发送时立即清空输入框并显示用户气泡，下方显示带扫光的「正在启动任务」。收到思考、工具或正文后切换到实际内容。活动标题右侧的箭头随文案宽度平滑移动，尚无详情时隐藏。启用减少动态效果时直接切换。 |
| 思考 | 默认折叠为 `已思考 Xs`，点击展开。 |
| 工具调用 | 连续工具调用聚合成一行摘要：`已执行 N 个操作 · 已读取 N 个文件 · 已运行 N 条命令 >`。分类规则：`read/grep/glob/list` → 读取；`bash/shell` → 命令；其余 → 操作。点击原地展开明细。 |
| 完成态 | 本轮折叠为 `已完成 Xm Ys >`，正文完整渲染 Markdown。 |
| 运行中输入 | `Enter` 加入待发区，`⌘/Ctrl+Enter` 直接插话，`Shift+Enter` 换行，黑色 `■` 中止。占位文案提示排队和插话快捷键。 |
| 审批 / 表单 | 权限请求与表单请求以内联卡片出现在时间线末尾，由事件驱动，不弹模态。 |
| 免责声明 | Composer 下方显示 `内容由 AI 生成，请注意核实`（`text-caption`、`--text-muted`）。 |

### 3.3 交互状态

所有可交互元素都必须覆盖以下状态，并且只用 Token 表达：

| 状态 | 表现 |
| :--- | :--- |
| hover | `bg-hover` |
| active / selected | `bg-active` + `text-primary` + `font-medium` |
| focus-visible | `outline` 2px `--focus-ring`，偏移 2px；**不能去掉焦点环** |
| disabled | `opacity-50` + `cursor-not-allowed`，并设置原生 `disabled` / `aria-disabled` |
| loading | 按钮内用 `Loader2` 旋转图标替换左侧图标，保持宽度不变 |

异步区域必须设计 **加载 / 空 / 错误** 三种态：空态说明原因并给出下一步操作；错误态展示可读信息和重试按钮，不能只 `console.error`。

### 3.4 动效

- 时长：微交互 `120ms`，面板展开/拉宽 `200ms`，缓动统一 `cubic-bezier(0.2, 0, 0, 1)`，由 Token `--ease-standard` 提供。
- 遵守 `prefers-reduced-motion`，开启时关闭位移与逐字动画。
- **浮层动效**：锚定控件的浮层（DropdownMenu、Select、Popover）统一使用 `.tewio-menu`，以 Radix `transform-origin` 为原点按 `data-side` 方向做小幅位移（6px）+ 缩放淡入（`160ms / 220ms`）；光标触发的右键菜单（ContextMenu）统一使用 `.tewio-context-menu`，复用同样的向下轻展淡入节奏（不做横向滑出），收口在 `ui/Menu.tsx`。下拉选择统一用 `ui/primitives/Select`（Radix Select），禁止原生 `<select>` 或自写弹出层。
- **Dialog** 统一使用 `.tewio-dialog` 和 `.tewio-overlay`。面板沿用 §4.3 的浮层边缘，从中心展开（`96% → 100%`，`280ms`），关闭时收拢（`100% → 97.5%`，`180ms`）。静止时通过布局居中，不保留 `transform`。遮罩在 `240ms` 内淡入，应用 `10px` 背景模糊。由 Radix 控制退场和卸载。
- **界面/组件入场不做上浮（translateY）动画**：页面切换与设置页分区统一使用 `CrossfadeView` 交叉淡化（旧页短暂留底、新页带不透明底色叠层淡入 ~150ms，消除白底闪烁）；内联卡片使用淡入配合轻微缩放（scale）；折叠展开（`.tewio-collapsible`）保留高度展开 + 淡入淡出 + 模糊过渡。位移只允许出现在“跟随触发点方向”的浮层弹出上。
- **流式文本做逐字动画**：新增字符以短淡入（约 120ms）呈现，按 `requestAnimationFrame` 合批推进，不重复解析已渲染部分的 Markdown；轮次完成后移除动画包装，历史消息直接渲染。

### 3.5 可访问性

- 纯图标按钮必须有 `aria-label` 和 Tooltip（Radix Tooltip，`delayDuration=300`）。
- 全部功能可用键盘完成；弹窗与菜单的焦点管理交给 Radix。
- 文本与背景对比度 ≥ 4.5:1（`--text-muted` 只用于辅助信息，不用于正文）。

---

## 4. Design Tokens

Token 统一定义在 `app/styles/tokens.css`，**业务代码禁止写死色值、像素字号、任意阴影**。

### 4.1 字号（下限 12px）

| 工具类 | 字号 / 行高 | 用途 |
| :--- | :---: | :--- |
| `text-caption` | 12 / 16 | 分组头、路径副标题、统计徽章、免责声明 |
| `text-ui` | 13.5 / 20 | 控件、列表、菜单、抽屉、表单 |
| `text-nav` | 14 / 20 | 侧栏一级导航 |
| `text-body` | 14.5 / 24 | 输入框、消息气泡、Markdown 正文 |
| `text-code` | 13 / 21 | 代码块、Diff、文件预览、日志 |
| `text-heading` | 16 / 24 | 页面与弹窗标题、Markdown H2 |
| `text-display` | 30 / 40 | 空态欢迎标语 |

等宽文本和 Markdown 代码共用 `--font-mono`。桌面端内置 Maple Mono，中文使用系统字体。

禁止 `text-xs/sm/base/lg` 和 `text-[11px]` 这类写法。

### 4.2 颜色

当前采用冷中性浅色主题（以 `tokens.css` 现值为准）。语义变量分组如下：

| 分组 | 变量 |
| :--- | :--- |
| 背景 | `--bg-sidebar`、`--bg-canvas`、`--bg-surface`、`--bg-subtle`、`--bg-hover`、`--bg-active` |
| 边框 / 阴影 | `--border-hairline`、`--border-card`、`--shadow-floating` |
| 文本 | `--text-primary`、`--text-secondary`、`--text-muted` |
| 强调 / 状态 | `--accent-primary`、`--status-success`、`--status-danger`、`--status-warning`、`--focus-ring` |

**【整改】颜色要映射成 Tailwind 主题色。** 现在代码里大量写 `text-[var(--text-muted)]`、`bg-[var(--bg-hover)]`，既冗长又绕过了主题系统。规范写法是在 `@theme` 中用 `--color-*` 引用语义变量：

```css
@theme inline {
  --color-canvas: var(--bg-canvas);
  --color-subtle: var(--bg-subtle);
  --color-hover: var(--bg-hover);
  --color-active: var(--bg-active);
  --color-hairline: var(--border-hairline);
  --color-primary: var(--text-primary);
  --color-secondary: var(--text-secondary);
  --color-muted: var(--text-muted);
  --color-success: var(--status-success);
  --color-danger: var(--status-danger);
}
```

业务代码因此写成 `text-muted bg-hover border-hairline`。暗色主题只需要在 `[data-theme='dark']` 下覆盖语义变量，组件代码不用改。

**【整改】Main 进程同样不能写死色值。** `BrowserWindow.backgroundColor` 现在写死为 `#fafafa`，应改为从 `src/shared/theme.ts` 导出的常量，并和 `--bg-sidebar` 保持一致。

### 4.3 间距、圆角、层级

- 间距只用 Tailwind 4px 刻度（`1/1.5/2/3/4/6/8`），不写 `p-[7px]` 这类任意值。
- **完美圆角体系**（定义在 `tokens.css`）：
  - **连续曲率**：全部语义矩形圆角自动附带原生 CSS `corner-shape: var(--tewio-corner-shape)`（`superellipse(1.6)`，基于 Electron 44 / Chromium 152）；正圆与胶囊（`rounded-full`）保持 `round`。
  - **语义圆角阶梯**：`rounded-composer`（26px，悬浮输入框/交互卡片）、`rounded-dialog`（22px，模态弹窗/悬浮概览卡/消息气泡）、`rounded-card`（20px，一级卡片/代码块/表格）、`rounded-menu`（16px，弹出菜单/浮层）、`rounded-panel`（14px，二级子卡/提示条/分段轨道）、`rounded-control`（12px，按钮/输入框/导航行/标准图标按钮）、`rounded-chip`（8px，微小标签/行内代码/微型图标按钮）。
  - **同心嵌套自动推导**：外层语义圆角自动发布 `--radius-outer` 并重置 `--radius-inset: 0px`；容器通过 `concentric-p-*`（同时设 `padding` 与 `--radius-inset`）或 `concentric-inset-*`（非对称内边距）声明内边距，内层贴角元素（菜单高亮项、选中阴影导航项、分段滑块等）使用 `rounded-nested` 自动推导 `max(8px, R_outer - inset)`。
  - 禁止 Tailwind 默认圆角（`rounded`、`rounded-sm/md/lg/xl/2xl`）与任意像素圆角（`rounded-[Npx]`），由 ESLint 强制拦截。
- **浮层边缘**：所有悬浮面板统一使用 `shadow-floating`。由一圈 0.5px、8% 黑色的不模糊外描边和一层向下 1px、模糊 2px 的轻阴影组成。圆角按面板类型选择，外框不再叠加 `border`、`ring` 或其他阴影。内部控件的键盘焦点环保留。
  - 弹窗、菜单、右键菜单和 Toast 通过 `.tewio-dialog`、`.tewio-menu`、`.tewio-context-menu`、`.tewio-toast` 自动应用。下拉框和 Popover 复用菜单样式。
  - 新增独立悬浮面板时在外层使用 `shadow-floating`，例如悬浮概览和文件更新提示。普通页面卡片、输入框及其聚焦样式仍使用各自的语义 Token。
- 层级 Token：`--z-drawer`、`--z-popover`、`--z-dialog`、`--z-toast`，不写零散的 `z-50`。

---

## 5. 工程结构与分层

### 5.1 目录

目录树只列已存在的目录，尚未落地的拆分见 §11 整改清单；单个文件的职责写在文件内的文档注释里。

```text
apps/desktop/src/
├── shared/              # 三进程共享：纯类型 + 常量，零运行时依赖（IPC 契约、shell 与 stores 共用的类型；可 import type React）
├── main/                # Electron 主进程：应用生命周期与窗口（index.ts）
│   ├── sidecar/         # agent-runtime 子进程的定位与守护
│   ├── browser/         # 每个浏览器标签的 WebContentsView 与窗口生命周期
│   ├── workspace/       # 本地文件读写、Git、外部打开
│   └── ipc/             # IPC handler 注册
├── preload/             # contextBridge 暴露 window.tewioDesktop
└── renderer/src/
    ├── app/             # 组装根：App、bootstrap（唯一注册点）、全局样式与 Token
    │   └── assets/      # 样式引用的字体等静态资源
    ├── shell/           # 工作台骨架：布局、Sidebar、TopBar、InspectorDrawer、注册表与契约
    ├── features/        # 业务模块，一个 feature 一个目录，互不 import
    │   ├── chat/        # 会话与输入
    │   ├── browser/     # 地址栏、导航、原生网页可见范围
    │   ├── file-preview/ # 文件引用、CodeMirror 源码、Markdown 所见即所得编辑与 HTML 实时预览
    │   ├── workspace/   # 工作目录树和 Git Diff
    │   ├── inspector-widgets/ # 悬浮概览卡片
    │   ├── mcp/         # MCP Server
    │   ├── notifications/ # 通知
    │   ├── plugins/     # 本地 Pi 插件管理与资源启停
    │   ├── settings/    # 设置
    │   └── skills/      # 当前工作区合并后的技能列表
    ├── stores/          # 按领域划分的 Zustand store
    ├── sdk/             # 通信与协议层（无 React 依赖）：HTTP + SSE 客户端、SSE 解析、事件投影
    └── ui/              # 无业务的基础组件
        ├── primitives/  # 基于 Radix 的交互原语
        └── markdown/    # Markdown / KaTeX 渲染与流式文本
```

### 5.2 依赖规则

| 层 | 可以依赖 | 禁止依赖 |
| :--- | :--- | :--- |
| `app/` | 全部 | — |
| `shell/` | `stores`、`sdk`、`ui`、`shared` | `features/*` |
| `features/<x>/` | `shell/contracts`、`stores`、`sdk`、`ui`、`shared` | 其他 `features/*`、`shell` 的实现文件 |
| `stores/` | `sdk`、`shared`、其他 store 暴露的 action | `features`、`shell`（含 `shell/contracts`）、`ui`、React 组件 |
| `sdk/` | `@tewio/protocol`、`shared` | React、`stores` 以及以上各层 |
| `ui/` | 第三方 UI 库、`ui` 内部 | 任何业务层（`stores`、`sdk`、`features`） |
| `main/` | `shared`、Node / Electron | `renderer`、`preload` |

补充规定：

- **【整改】** `App.tsx` 现在直接 import `features/settings/SettingsDialog` 和 `features/notifications/NotificationsDialog`。弹窗类功能要新增 `OverlayContribution` 注册表，由 `bootstrap.ts` 注册，`App` 只渲染注册表内容。
- **【整改】** `shell/contracts.ts` 依赖了 `sdk/event-projection` 的 `ProjectedToolCall`。允许这种依赖（shell → sdk 合法），但契约文件只能 `import type`。
- **【整改】** `bootstrap.ts` 里的 `installAutoHideScrollbars` 是 UI 行为，要移到 `ui/scrollbar.ts`，由 bootstrap 调用；bootstrap 只做装配。
- `shell` 与 `stores` 都要用的类型（如 `SidebarTab`）放在 `src/shared/`，不放进 `shell/contracts`。
- 跨 feature 共享的逻辑如果是纯 UI，下沉到 `ui/`；如果是数据，下沉到 `stores/` 或 `sdk/`。不允许复制粘贴。

### 5.3 扩展点（注册表）

注册表统一用 `shell/registries.ts` 的 `ContributionRegistry<T extends { id; order }>`：id 重复时抛错，`list()` 按 `order` 排序。

| 注册表 | 契约 | 用途 |
| :--- | :--- | :--- |
| `pageRegistry` | `PageContribution` | 侧栏一级入口与主视图；`onSelect` 可选，用于“新建任务”这类动作 |
| `inspectorWidgetRegistry` | `InspectorWidgetContribution` | 概览卡片通过 `openTab` 发出打开请求 |
| `sidebarRegistry` | `SidebarContribution` | 在组装根注册文件、浏览器、工作区和 Diff 视图。启动页与菜单共用后三者。 |
| `toolRendererRegistry` | `ToolRendererContribution` | 按 `matches(toolCall)` 选专用工具卡片，没有匹配时用默认渲染 |
| `overlayRegistry`【新增】 | `OverlayContribution { id; order; Component }` | 全局弹窗（设置、通知等） |

规则：

- 每个 feature 的 `index.ts` 只导出 Contribution 描述符，不导出内部组件。
- **`app/bootstrap.ts` 是唯一调用 `register` 的地方**。
- `order` 取 10 的倍数，方便插入。
- 新增一个页面 / Widget 只需改两处：新建 feature 目录，在 bootstrap 里加一行注册；不改 shell。

---

## 6. 状态管理规范

### 6.1 Store 划分

**【整改】** 现在 `workbench-store` 同时管导航、布局、弹窗、工作区收藏、模型/思考级别/agent 选择；`runtime-store` 同时管连接、设置、Provider、Skill。按领域拆成：

| Store | 职责 | 是否持久化 |
| :--- | :--- | :--- |
| `layout-store` | 侧栏开合与宽度、Inspector 模式和宽度，目前由 workbench-store 管理 | 宽度持久化 |
| `sidebar-store` | 按会话 ID 管理标签列表和选中项，工作区与 Diff 在会话中各自唯一 | 否 |
| `document-store` | 按文件真实路径管理标签打开顺序、各自快照、唯一编辑草稿和保存结果 | 否 |
| `git-store` | 当前目录的 Git 摘要、刷新进度和错误 | 否 |
| `navigation-store` | 当前页面、搜索、弹窗开关（settings / notifications） | 否 |
| `workspace-store` | 已保存的工作区、当前选中的工作区 | 是 |
| `composer-prefs-store` | 选中的模型、思考级别、agent 模式 | 是 |
| `connection-store` | Runtime 连接信息、`RuntimeClient` 实例、初始化/重启 | 否 |
| `providers-store` / `settings-store` / `skills-store` | 对应资源的缓存与增删改 | 否（以服务端为准） |
| `session-store` | 会话列表、当前会话、消息、实时事件缓冲、交互回复 | 否 |
| `notification-store` | 根据会话摘要变化记录后台提醒，供消息列表、铃铛和会话行共用 | 本机保存提醒版本和已读状态 |

仅在后台会话出现失败、中止或等待交互时生成提醒。当前聊天的错误（包括压缩失败）留在聊天中，切走后不补发。首次加载会恢复已记录的提醒并提示仍待处理的交互，不把历史失败和中止转成新消息。

消息页用独立的圆角卡片展示每个会话当前的后台提醒。只有未读失败在项目和最近任务中显示红色感叹号。打开对应会话或点击「全部已读」会消除未读标记，保留卡片和待审批操作。会话进入下一轮后移除旧卡片，后台再次失败时重新提醒。

单个 store 文件不超过 300 行，超出就继续拆。

### 6.2 写法

```ts
// stores/workspace-store.ts
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { safeLocalStorage } from './persist'

interface WorkspaceState {
  saved: string[]
  selected: string | null
  add: (dir: string) => void
  remove: (dir: string) => void
  select: (dir: string | null) => void
}

export const useWorkspaceStore = create<WorkspaceState>()(
  persist(
    (set) => ({
      saved: [],
      selected: null,
      add: (dir) => set((s) => { const d = dir.trim(); return d ? { saved: s.saved.includes(d) ? s.saved : [d, ...s.saved], selected: d } : s }),
      remove: (dir) => set((s) => { const saved = s.saved.filter((x) => x !== dir); return { saved, selected: s.selected === dir ? (saved[0] ?? null) : s.selected } }),
      select: (selected) => set({ selected })
    }),
    { name: 'tewio.workspace', version: 1, storage: safeLocalStorage }
  )
)
```

规则：

- **【整改】持久化统一用 `zustand/middleware` 的 `persist`**，配合 `stores/persist.ts` 提供的 `safeLocalStorage`（只在这一处 try/catch）。不要在每个 action 里手写 `localStorage` 加 try/catch。key 统一用 `tewio.<domain>` 前缀，并带 `version` 方便迁移。
- **敏感数据**（authToken、API Key）不能进 localStorage，也不能进任何会持久化的 store。
- 组件订阅必须用 selector 取最小切片：`useLayoutStore((s) => s.sidebarWidth)`。需要取多个字段时用 `useShallow`。禁止 `const store = useXxxStore()` 整体订阅。
- 能从已有状态推导出来的值不进 store，用 selector 或 `useMemo` 计算（例如 `isStreaming` 由会话状态推导）。
- 异步 action 自己负责 loading / error 状态，错误统一转成 `string` 给 UI 展示，原始错误交给日志。

### 6.3 跨 store 协作

- store 之间只能调用对方**公开的 action 或 `getState()` 只读取值**，不能直接 `setState` 别的 store。
- **【整改】** `session-store` 通过 `useRuntimeStore.getState().client` 拿客户端，这个方式保留，但统一封装成 `connection-store` 导出的 `requireClient()`：未就绪时抛出类型化的 `RuntimeNotReadyError`。
- 组件里不允许出现 `useXxxStore.getState()`（事件回调除外）；feature 的 `index.ts` 描述符中 `onSelect` 调用 action 属于允许范围。

### 6.4 资源型 store 的变更模式

**【整改】** `runtime-store` 的每个 action 都重复“判断 client → 调用 → 重新拉列表 → 失败时手动拼兜底列表”。手动拼兜底数据会造成前端状态和服务端不一致，必须去掉。统一写成：

```ts
async function mutate<T>(op: (c: RuntimeClient) => Promise<T>, refresh: Array<() => Promise<void>>): Promise<T> {
  const result = await op(requireClient())
  await Promise.allSettled(refresh.map((r) => r()))   // 刷新失败只记录错误，不伪造数据
  return result
}

upsertCustomProvider: (id, input) =>
  mutate((c) => c.upsertCustomProvider(id, input), [refreshProviders, refreshSettings])
```

- 服务端是唯一事实来源：变更成功后重新拉取；刷新失败时保留旧值，并设置 `error`。
- `refreshXxx` 不能用 `.catch(() => [])` 吞错，否则 UI 无法区分“列表为空”和“请求失败”。

### 6.5 流式事件

- 高频事件（`session.text.delta`、`session.reasoning.delta`、`session.tool.input.delta`、`session.tool.progress`）先进 store 内的缓冲区，按 `requestAnimationFrame` 合批写入；低频事件立即刷新缓冲后写入。
- 切换会话时：中止当前流（`AbortController`），清空缓冲，递增 `viewEpoch`；所有异步回调写状态前都要校验 epoch 和会话 id，防止旧请求覆盖新视图。
- 后台轮询只在存在活跃会话（`running` / `waiting_interaction`）时开启，间隔 2s，没有活跃会话时立即停止。
- 已完成的轮次组件用 `React.memo` 隔离，流式更新只重绘最后一轮。

---

## 7. 通信层规范（`sdk/`）

### 7.1 RuntimeClient

- 所有 Runtime HTTP 调用都经过 `RuntimeClient.request()`：统一拼 baseUrl、带 Bearer、解析 JSON、把错误转成 `RuntimeApiError(status, code, message)`。组件和 store 里不能直接调 `fetch`。
- 路径参数一律 `encodeURIComponent`；query 用 `URLSearchParams` 构造。
- 方法名 = 动词 + 资源，和后端路由一一对应：

| 方法 | 接口 |
| :--- | :--- |
| `listSessions` / `getSession` / `deleteSession` | `GET /sessions`、`GET/DELETE /sessions/{id}` |
| `getSessionMessages` | `GET /sessions/{id}/messages` |
| `startSession` | `POST /sessions/{id}/start` |
| `followUpSession` / `steerSession` / `abortSession` | `POST /sessions/{id}/follow-up \| steer \| abort` |
| `queueMessage` | `POST /sessions/{id}/queue` |
| `steerPending` / `withdrawPending` | `POST /sessions/{id}/queue/{messageId}/steer` 或 `withdraw` |
| `deletePending` | `DELETE /sessions/{id}/queue/{messageId}` |
| `replyPermission` / `replyForm` / `cancelForm` | 交互回复接口 |
| `streamSession` | `GET /sessions/{id}/stream`（SSE） |
| `getSettings` / `updateSettings` | `GET/PUT /settings` |
| `listProviders` / `connectProvider` / `upsertCustomProvider` / … | `/providers/*` |
| `listCommands` | `GET /commands?workspace_dir=…`，运行中改用 `session_id`，读取 Pi 当前轮次的命令 |
| `listSkills` | `GET /skills?workspace_dir=…`，合并去重后的可用技能 |
| `listPlugins` / `installPlugin` | `GET / POST /plugins`，仅本地 |
| `updatePlugin` / `removePlugin` | `PUT / DELETE /plugins/:id`，仅本地 |

Composer 仅在光标位于开头的 `/命令名` 内时查询。方向键选择，Tab 或点击补全，Esc 关闭。Enter 补全未输入完整的命令，完整命令沿用普通消息的发送快捷键。参数展开和执行由运行时负责。

Composer 支持粘贴、文件选择和聊天区拖放，可混合添加图片与本地文件。图片与文件卡片保留在各会话草稿中，可单独移除。普通文件通过 preload 的 `webUtils.getPathForFile` 获取路径，提交时将路径附在消息正文中，供本地 Agent 按需读取。文件内容留在原位置。表格等同时提供文本和内存位图时保留浏览器的文本粘贴行为。

图片以原始字节交给 Pi 处理。点击草稿和消息中的缩略图可预览图片，在适应窗口和原始尺寸间切换。草稿预览使用添加的原图，消息预览使用 Pi 处理并保存的图片。

新建任务和续聊在发出 `start` 请求时显示临时气泡，文字、文件路径和原图来自本次提交。临时气泡与正式历史分开，收到 HTTP 202 后继续显示，直到 Runtime 通过 `session.user.submitted` 或快照确认本轮输入。没有用户消息的命令在本轮结束时移除临时气泡。发送请求失败时标记失败、恢复原草稿并提供「重试发送」。修改草稿会撤下失败气泡和重试入口。已接受的任务执行失败时显示原始错误，避免误重发。

运行中输入框上方展示当前快照和 SSE 提供的待发列表，最多四行，超出后滚动。`pending` 消息可引导、删除或通过「更多」取回编辑。编辑保留已有草稿，将原文和图片追加到原会话，超出图片上限时先提示，不发起取回。用户修改后手动发送。`queued` 消息由 Pi 接管，显示「待引导」或「待发送」，两种状态均可复制文本。实际投递后消息才进入时间线。

### 7.2 SSE

当前视图启动一轮后，使用 `startSession` 返回的 `runId` 从序号 0 订阅，确保立即结束的命令也能展示失败原因。打开历史会话、重新同步和执行结束时读取快照，有活动轮次时从快照游标继续。

浏览器原生 `EventSource` 不支持自定义 Header，因此统一使用 `fetch + ReadableStream + SseFrameParser`：

- 请求头带 `Authorization: Bearer` 和 `Last-Event-ID`（或 `afterSeq`），用于断线续传；
- 忽略注释帧（`: keepalive`）；
- 收到 `TERMINAL_EVENT_TYPES` 中的事件后主动结束流；
- 由调用方传入 `AbortSignal` 控制生命周期，**中止流不等于中止会话**。

### 7.3 事件投影

`event-projection.ts` 是纯函数模块：输入历史消息和实时事件，输出渲染用的轮次结构（用户消息、思考段及耗时、工具分组计数、正文、待处理交互、Token 用量）。历史回放和实时流走同一套投影，保证重启前后展示一致。

- 不依赖 React，不读 store，不产生副作用；
- 每种事件类型都要有单测覆盖，包括乱序和重复事件；
- **【整改】** 文件现有 745 行，按“合并事件 / 构建轮次 / 工具分类”拆成 `projection/` 子目录，每个文件不超过 300 行。

### 7.4 类型

- Runtime 协议类型只有一个来源：`@tewio/protocol`。`sdk/runtime-types.ts` 只做再导出，以及补充前端专用的派生类型，**不能重新声明后端已有的结构**。
- 规划中的 Go 组织 API 按[总体架构 §6.1](../architecture.md#61-通信边界)从平台 OpenAPI 生成客户端类型，接入 `sdk/`。组织请求独立管理地址与身份，不复用本机 Runtime 的 Bearer。
- 后端返回值在 `RuntimeClient` 边界按协议类型断言；关键接口（settings、providers）可以用 protocol 包里的 zod schema 做运行时校验。

### 7.5 桌面桥接

右侧栏和环境概览统一通过桌面桥接调用本地能力。其他模块按相同规则迁移。

- `sdk/desktop-bridge.ts` 导出类型化的 `desktop()`，**这是 Renderer 访问桥接对象的唯一入口**；
- 组件不能直接 `await` 桥接调用并手写 `cancelled` 标志，要封装成 feature 内的 hook（如 `useGitSummary(workspaceDir)`），返回 `{ data, loading, error, reload }`。

---

## 8. Electron Main / Preload 规范

### 8.1 窗口安全

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`（现状已满足，属于硬性要求）。
- `setWindowOpenHandler` 一律 `deny`；只有主窗口的 `http(s)` 外链才交给 `shell.openExternal`。浏览器使用独立分区和沙箱，不加载工作台 Preload。
- 禁止 `webSecurity: false`、`allowRunningInsecureContent`，也不能关闭 CSP；`index.html` 必须设置 CSP，`connect-src` 只放行 `http://127.0.0.1:*`。

### 8.2 IPC

- 通道名在 `shared/ipc-contracts.ts` 的 `IPC_CHANNELS` 中集中定义，格式为 `tewio:<domain>:<action>`。
- 只用 `invoke/handle` 这种请求-响应模式；需要推送时，用 `webContents.send` 加 Preload 中带退订函数的 `on*` 方法。
- Preload 只暴露 `TewioDesktopBridge` 里声明的方法，**不能透传 `ipcRenderer`**。
- **【整改】** Main 端 handler 现在直接信任 Renderer 传来的参数。所有 handler 都要先校验入参类型（字符串、长度、枚举），再执行。工作区目录和 Git 操作使用会话目录。独立文件编辑器允许工作目录外的路径，遵循本机文件系统权限。
- handler 抛出的错误统一转成 `{ code, message }`，不能把堆栈或本机绝对路径之外的敏感信息带给 Renderer。

### 8.3 本地能力

- `git` 等外部命令一律 `execFile(cmd, args, { cwd })`，禁止用 `exec` 拼字符串。
- 工作区目录和 Git 以工作目录为基准，Git 对未跟踪文件的预览最多读取前 256 KiB 用于展示。编辑器通过独立的文件接口读取完整 UTF-8 文本，支持工作目录外的绝对路径。相对引用以会话目录或所属 Markdown 文件目录为基准。
- 正文路径、行内代码、Markdown 本地链接经文件核实后显示引用。围栏代码、公式和普通网址保留原行为。同一个会话内按规范路径复用标签，行号只用于定位。
- Markdown 在「预览」中直接编辑标题、段落、表格、列表和任务项。通过「格式工具」展开排版选项，编辑时用 Cmd/Ctrl 加点击打开嵌套链接。切换到源码可检查序列化后的 Markdown。保留前置元数据和文件末尾换行，富文本修改可能规范化表格、列表和空白。带行号的引用优先定位源码。
- 源码使用 CodeMirror，按文件名加载语言包。Markdown 与源码编辑器按需加载。HTML 默认打开预览，另提供源码和上下分栏模式。预览读取当前标签内容，停笔 180 ms 后更新，无需等待自动保存。
- 主进程通过 `tewio-preview:` 提供一次性 HTML 文档，只接受工作台主框架提交的正文。预览在沙箱 iframe 内使用独立内容安全策略，可执行内联样式和脚本，无工作台桥接，不读取相邻文件、不加载远程资源。主窗口 `script-src` 保持不变。
- 同一文件最先打开的标签可以编辑，其余标签保留各自磁盘快照。停笔 400 ms 后自动保存，或通过 Cmd/Ctrl+S 立即保存。主进程核对版本后替换文件，保留 BOM、换行和权限。保存失败保留草稿，成功后其他旧预览可点击刷新。关闭编辑标签并完成保存后顺序交接，旧快照刷新后方可输入。
- 隐藏页面时保留网页实例，关闭标签、删除会话成功或销毁窗口才释放。工作台关窗与退出共用保存检查。重启不恢复标签。

- **【整改】** `local-tools.ts` 按能力拆成 `git.ts`、`files.ts`、`external-open.ts`、`path-guard.ts`。

### 8.4 Sidecar

- `SidecarManager` 通过 `ELECTRON_RUN_AS_NODE=1` 使用 Electron 内置 Node。开发和预览加载 `services/agent-runtime/dist/main.js`，安装包加载 `resources/runtime/main.js`。入口缺失时报告目标路径并终止本次启动。
- `pnpm dev` 等待 esbuild 首次构建及内置 Skill 同步完成，再启动 Electron。之后增量构建只更新磁盘产物。在「运行时与诊断」中重启 Sidecar 可加载新代码。构建失败会移除旧入口，已启动的进程保持运行。
- 桌面包的 `build` 依次构建 Runtime、检查桌面端类型并构建 Electron 应用。预览、解包和各平台打包均复用此流程。electron-builder 将 Runtime 的 `out/dist/` 和 `out/node_modules/` 分别复制到 `resources/runtime/` 和 `resources/runtime/node_modules/`，保留生产依赖内部的目录结构。
- 端口：在 `127.0.0.1` 上随机选空闲端口；令牌：`crypto.randomBytes(32)`，**只通过环境变量传递**。
- `TEWIO_RUNTIME_URL` 直连外部 Runtime（`mode: 'attached'`），优先于 `TEWIO_RUNTIME_ENTRY` 指定的自定义本地入口。两者都会跳过开发服务器的自动构建与监听。独立源码调试使用 `pnpm dev:runtime`。
- 轮询 `GET /healthz` 判断就绪，超时报 `error`；stdout/stderr 存入有界环形日志（500 行），供设置页诊断。
- 退出时先优雅停止，超过宽限期再强制结束进程树。

---

## 9. 代码规范

### 9.1 命名与文件

| 对象 | 规范 | 示例 |
| :--- | :--- | :--- |
| React 组件文件 | PascalCase.tsx，一个文件只导出一个主组件 | `ComposerCard.tsx` |
| 非组件模块 | kebab-case.ts | `event-projection.ts` |
| Hook | `useXxx`，放在 `hooks/` 或与使用方同目录 | `use-git-summary.ts` 导出 `useGitSummary` |
| Store | `xxx-store.ts` 导出 `useXxxStore` | `layout-store.ts` |
| 常量 | `SCREAMING_SNAKE_CASE` | `BACKGROUND_POLL_INTERVAL_MS` |
| 类型 / 接口 | PascalCase；Props 命名为 `XxxProps` | `InspectorWidgetProps` |
| 测试 | 与源文件同目录，`*.test.ts(x)` | `sse-parser.test.ts` |

- 一律用命名导出，不用 `export default`（配置文件除外）。
- 导入路径：跨层用别名 `@renderer/*`、`@shared/*`，同一 feature 内用相对路径；禁止 `../../..` 跨层。
- **【整改】文件体量上限**：组件文件 ≤ 300 行，其他模块 ≤ 400 行。超标的 `ModelsSection.tsx`（1831 行）、`CustomProviderEditors.tsx`（968 行）、`InteractionBanner.tsx`（623 行）、`Sidebar.tsx`（451 行）、`ComposerCard.tsx`（428 行）要优先拆分：先把数据逻辑抽成 hook，再按 UI 区块拆子组件。

### 9.2 TypeScript

- 开启 `strict`，并开启 `noUncheckedIndexedAccess`、`noImplicitOverride`。
- 禁止 `any`（必须用时写 `unknown` 再收窄）；禁止非空断言 `!`，除非紧跟注释说明为什么一定非空。
- 联合类型的状态用判别联合，并用 `switch` 加 `satisfies never` 做穷尽检查。
- 导出函数显式写返回类型；组件返回类型写 `React.JSX.Element`。
- 纯类型导入用 `import type`。

### 9.3 React

- 组件只负责渲染和交互，数据获取、订阅、副作用放进 hook 或 store action。
- `useEffect` 只用来和外部系统同步（订阅、DOM、桥接调用），不用来派生状态；异步 effect 必须可取消（`AbortController` 或卸载标志由 hook 统一封装）。
- 列表 `key` 用稳定 id，禁止用数组下标（静态列表除外）。
- 只在 Profiler 确认有性能问题时才用 `useMemo/useCallback`；流式路径（时间线、Markdown）属于已确认的热点。
- 条件 class 用 `cn()`（clsx + tailwind-merge）；重复出现 3 次以上的 class 组合，提成 `ui/primitives` 组件或在组件内定义 `variants` 对象。
- **【整改】** `ui/menu-styles.ts` 这类“导出 class 字符串”的写法要改成组件封装（`ui/primitives/Menu`），调用方不再拼 class。

### 9.4 文案与注释

- 界面文案用中文，标点用全角；术语统一使用：会话、工作区、技能（Skill）、模型、供应商。
- 文案集中写在组件顶部的常量里，暂不引入 i18n 框架，但不要在 JSX 里分散写长句。
- 注释说明“为什么”，不复述代码；对外导出的 API 用 TSDoc。注释语言跟随所在文件（中文优先）。

### 9.5 错误处理

- 禁止空 `catch`。确实可以忽略的错误，要写一行注释说明原因（现有 `// Ignore` 会因 persist 迁移而消失）。
- 临时操作反馈统一调用 `toast.success` 或 `toast.error`。全局 Toast 在窗口顶部居中，浮于弹窗之上，不占页面布局空间。白底圆角，边缘遵循 §4.3，成功用绿色图标，失败用红色图标。入场下滑淡入，退场上滑淡出，遵守减少动态效果偏好。
- 成功提示 3 秒、失败提示 6 秒后自动关闭。悬停或聚焦时暂停，可手动关闭。同类同文案的重复提示重新计时，同时最多显示三条，其余排队。临时提示不写入后台消息列表。
- 聊天执行错误、发送失败、文件冲突、需要重试或修复的持久状态保留在对应内容旁。待审批操作沿用交互卡片。
- 错误转字符串统一用 `sdk/errors.ts` 的 `toErrorMessage(err)`，不要到处写 `err instanceof Error ? err.message : String(err)`。

### 9.6 Lint 与格式化（落到配置）

`eslint.config.mjs` 需要补充：

```js
{
  files: ['src/renderer/src/**/*.{ts,tsx}'],
  rules: {
    'no-restricted-imports': ['error', { patterns: [
      { group: ['@renderer/features/*'], message: 'features 只能由 app/bootstrap 引用' }
    ]}],
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/consistent-type-imports': 'error',
    'max-lines': ['warn', { max: 400, skipBlankLines: true, skipComments: true }]
  }
},
{ files: ['src/renderer/src/app/**'], rules: { 'no-restricted-imports': 'off' } }
```

- features 之间互相引用、shell 引用 features 等边界规则，用 `eslint-plugin-boundaries`（或 dependency-cruiser）按 §5.2 表格配置，并接入 CI。
- 增加一条自定义规则或 `no-restricted-syntax`，禁止 className 里出现 `#hex`、`text-[Npx]`、`text-(xs|sm|base|lg|xl)`、`rounded-[...]` 与 Tailwind 默认 `rounded` / `rounded-(xs|sm|md|lg|xl|2xl|3xl|4xl)`。
- Prettier 以仓库现有 `.prettierrc.yaml` 为准，不单独争论格式。

---

## 10. 测试规范

| 类型 | 范围 | 要求 |
| :--- | :--- | :--- |
| 单测（Vitest） | `sdk/`（SSE 解析、事件投影、客户端错误映射）、`stores/`（action 与竞态）、纯 helper | sdk 和 store 新增逻辑必须附测试；覆盖失败模式（断流、乱序、重复、过期 epoch） |
| 组件测试 | 复杂交互组件（Composer 快捷键、交互卡片） | 用 Testing Library，按用户行为断言，不断言实现细节 |
| E2E（Playwright + Electron） | 启动 → 连接 runtime → 发起会话 → 流式完成 → 重启后恢复历史 | 每次发布前跑；关键路径回归 |

- 测试不依赖真实网络，`RuntimeClient` 用注入的 fake 替代；store 测试每个用例前重置状态。
- 提交前执行 `pnpm lint && pnpm typecheck && pnpm test`。

---

## 11. 整改清单（按优先级）

| # | 事项 | 涉及 |
| :---: | :--- | :--- |
| 1 | 增加 ESLint 边界规则与样式禁用规则，接入 CI | `eslint.config.mjs` |
| 2 | 颜色映射为 Tailwind 主题色，批量替换 `[var(--…)]` 和硬编码色值 / 字号；Main 进程色值收敛到 `shared/theme.ts` | `tokens.css`、各组件、`main/index.ts` |
| 3 | 拆分 `workbench-store` / `runtime-store`，persist 统一，去掉伪造兜底数据 | `stores/` |
| 4 | 新增 `sdk/desktop-bridge.ts` 与数据 hook，组件不直接访问桥接 | `features/inspector-widgets`、`features/settings` |
| 5 | IPC 入参校验、`openExternal` 协议校验、CSP | `main/`、`renderer/index.html` |
| 6 | 拆分超大文件：ModelsSection 拆到 `settings/models/`，`widgets.tsx` 按 Widget 拆成 `environment/`、`artifacts/`、`references/`，`BrowserWindow` 配置从 `main/index.ts` 拆到 `main/window.ts`；另有 CustomProviderEditors、InteractionBanner、event-projection | `features/settings`、`features/inspector-widgets`、`features/chat`、`sdk/`、`main/` |
| 7 | `overlayRegistry` 替代 App 直接 import 弹窗；滚动条逻辑移出 bootstrap | `app/`、`shell/` |
| 8 | `local-tools.ts` 按能力拆分（`git.ts`、`files.ts`、`external-open.ts`、`path-guard.ts`），并补充 `path-guard` 符号链接校验 | `main/workspace/` |

---

## 12. 已确认决策

1. 当前本地工作台的侧栏一级入口为 **新建任务 / Skill / MCP / 插件**；通知与设置入口并排放在侧栏底部；以后的新页面通过 `pageRegistry` 扩展。插件页显示完整包内清单，Skill 页只显示当前工作区实际合并结果。市场链接由系统浏览器打开；本地插件通过 `pickPluginSource` 选择，代码只在 Runtime 中加载。
2. 顶栏切换概览和右侧栏，保留动画、已选标签和网页实例。执行 `pnpm build:desktop` 后运行 `pnpm --filter @tewio/desktop test:e2e`，在隔离目录检查真实会话、Markdown 引用、编辑权交接、磁盘冲突、退出写盘与网页显隐。
3. 暂不拆分 `packages/sdk-client` / `packages/ui-core`；`sdk/` 和 `ui/` 保持零业务依赖，等出现第二个消费端时再平移出去。
4. 桌面与 TypeScript Runtime 的协议只通过 `@tewio/protocol` 共享，不走代码生成。
