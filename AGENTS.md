# AGENTS.md

Repository-wide instructions for coding agents working on Tewio.

## Overview

Tewio (The Enterprise Workspace for Intelligent Organizations) supports local and cloud modes. It is a pnpm monorepo with three packages:

- `apps/desktop` (`@tewio/desktop`): an Electron app built with electron-vite, React 19, Zustand and Tailwind 4.
- `services/agent-runtime` (`@tewio/agent-runtime`): a TypeScript HTTP + SSE service built on Hono. It hosts Pi Agent (`@earendil-works/pi-coding-agent`) in-process and stores data with `node:sqlite` (WAL).
- `packages/protocol` (`@tewio/protocol`): the shared API, event and transcript contracts, written with Zod. It is consumed as TS source (`exports` points at `src/index.ts`) and has no build step.

The design docs are written in Chinese: `docs/architecture.md`, `docs/agent-runtime/agent-runtime-design.md` and `docs/desktop/desktop-frontend-design.md`. Read the runtime design doc before changing session or stream consistency (snapshot, `execution_id`, `Last-Event-ID` replay).

The directory trees live in the design docs only: the package level in `architecture.md` §5, and the module level in the runtime design doc §2 and the desktop design doc §5.1. They stop at directories; describe a single file's responsibility in its own doc comment. When a change adds, removes, renames or moves a module directory, or changes a layer's responsibility or dependency direction, update the matching tree (and the dependency rules below) in the same change.

## Commands (run from the repo root)

```bash
pnpm dev                  # compile and watch local runtime code, then launch the desktop app
pnpm dev:runtime          # runtime only (tsx watch)
pnpm dev:desktop:attach   # desktop attached to an external runtime at 127.0.0.1:8765 (TEWIO_RUNTIME_URL)
pnpm typecheck            # protocol + runtime + desktop
pnpm lint                 # Oxlint (runtime + desktop)
pnpm format               # Prettier (desktop only)
pnpm check                # lint + typecheck
pnpm test                 # runtime tests, then desktop tests (vitest run)
pnpm build:runtime        # compile to services/agent-runtime/dist/ and deploy with production dependencies to out/
pnpm build:desktop        # desktop build includes runtime, desktop typecheck and electron-vite build
pnpm --filter @tewio/desktop test:e2e   # after build:desktop, real Electron in a temporary profile
pnpm --filter @tewio/desktop start  # build once and preview the desktop app
```

To run a single test file or test name:

```bash
pnpm --filter @tewio/agent-runtime exec vitest run tests/e2e/session-lifecycle.e2e.test.ts -t "<name>"
pnpm --filter @tewio/desktop exec vitest run src/renderer/src/stores/session-store.test.ts
```

Runtime E2E scenarios are grouped by behavior in `tests/e2e/` (15s timeout), with a shared HTTP/SSE fixture and fake model server. Desktop tests are unit tests matching `src/**/*.test.ts`, with `@renderer` and `@shared` aliases.

The two packages use different Prettier styles. `services/agent-runtime` uses 4-space indentation, and `apps/desktop` uses 2-space indentation. Each package has its own `.prettierrc.yaml`/`.editorconfig`.

## Architecture

### Desktop ↔ runtime

The Electron main process (`src/main/sidecar/`) spawns the runtime as a sidecar with `--mode local --host 127.0.0.1 --port N`, using Electron's Node (`ELECTRON_RUN_AS_NODE=1`). `runtime-locator.ts` resolves the launch target in this order:

1. `TEWIO_RUNTIME_ENTRY`
2. the packaged `resources/runtime/main.js`
3. `services/agent-runtime/dist/main.js` in development and preview

A missing entry fails startup. `pnpm dev` waits for the first successful esbuild build and watches Runtime and protocol source plus builtin Skill assets. Restart the Sidecar to load updated code. `TEWIO_RUNTIME_URL` attaches to an external runtime without spawning a child. Both overrides skip the development watcher. Use `pnpm dev:runtime` for independent source debugging with `tsx watch`.

The renderer talks to the runtime over HTTP/SSE through `src/renderer/src/sdk/`: `runtime-client`, `sse-parser`, and `event-projection`, which projects `AgentEvent`s into UI state. Main and renderer share IPC contracts in `src/shared/ipc-contracts.ts`.

### Desktop layering (`apps/desktop/src`)

The renderer (`renderer/src/`) is split into `app/` (composition root), `shell/` (workbench layout and registries), `features/*` (business modules), `stores/` (Zustand), `sdk/` (runtime communication) and `ui/` (business-free components). The full rules are in `docs/desktop/desktop-frontend-design.md` §4 and §5.

#### Dependency rules

These are enforced by `no-restricted-imports` in `oxlint.config.mts`; `app/` is exempt.

- `shell/` must not import `features/*`.
- `features/<x>/` may import `shell/contracts`, `stores`, `sdk`, `ui` and `shared`, but not other features or shell implementation files. Move logic shared between features down into `ui/` (pure UI) or `stores/`/`sdk/` (data).
- `stores/` may import `sdk` and `shared`, but not React, `ui`, `shell` (including `shell/contracts`) or `features`. Types that both `shell` and `stores` need (e.g. `SidebarTab`) live in `src/shared/`.
- `sdk/` may import `@tewio/protocol` and `shared`, but not React, `stores` or any layer above.
- `ui/` must not import `stores`, `sdk`, `shell` or `features`.
- `main/` must not import `renderer/` or `preload/`.
- `app/bootstrap.ts` is the only place that registers contributions. A new page or inspector widget is a new feature directory plus one `register` call there; `shell/` does not change.

The right-hand overview and sidebar share a layout mode. Register sidebar views in `app/bootstrap.ts`. Keep tab data in `stores/sidebar-store.ts`, file snapshots and the single editor per canonical path in `stores/document-store.ts`, and live WebContentsViews in Main. Sidebar file and Git requests go through `sdk/desktop-bridge.ts` and typed preload IPC. A hidden tab keeps its resources. Closing a tab, deleting a session and exiting the app must handle pending saves first.

#### Styling

- Design tokens live in `app/styles/tokens.css`. Use semantic font sizes (`text-caption/ui/body/code/heading/display`) and semantic colors.
- Floating surfaces use `shadow-floating` with semantic corners (desktop design §4.3). Dialogs, menus, popovers and toasts inherit it from their shared classes. Apply it directly to standalone floating panels. Avoid additional borders, rings or shadows on the same surface.
- Lint rejects hard-coded hex colors in `className`, arbitrary pixel font sizes (`text-[11px]`) and Tailwind's default font sizes (`text-xs`…`text-xl`).

### Runtime layering (`services/agent-runtime/src`)

`main.ts` starts the HTTP server. `runtime.ts` is the composition root: it creates the stores, `PiHost` and the services, and wires them together.

#### Dependency rules

The Runtime Oxlint rule in `oxlint-boundaries.mjs` checks imports and re-exports in `src/`. Run `pnpm --filter @tewio/agent-runtime lint` after changing dependencies.

- Layers from high to low: `http` > `services` > `engine` > `extensions` / `storage` / `clients` > `shared`. A layer may depend only on lower layers, and may skip layers (e.g. `http` → `shared`); it must never depend on its own level's siblings or on a higher layer. Only the composition roots (`main.ts`, `runtime.ts`) may import across all layers; nothing else imports `http/`. HTTP may import the process configuration from `config.ts`.
- `services/` is the use-case layer (`SessionService`, `ProviderService`, `SettingsService`, `SkillService`, `PluginService`, `McpService`). It orchestrates the lower layers and is exposed to HTTP as `RuntimeServices`. Business logic goes here, not in routes, and stays independent of HTTP transport details.
- `services/session/` owns the session use cases. `SessionService` exposes queries and controls, `SessionExecutions` reserves one execution per session through final persistence, and `SessionTitles` manages title requests independently of execution completion. Each execution creates its own `InteractionGate`.
- Keep Pi SDK integration under `engine/pi/` and Pi extensions under `extensions/`. Limit `extensions/mcp/` to builtin server declarations and registration. `engine/pi/` owns MCP transports, connection testing, and tool adaptation. The stream hub and interaction gate stay in `engine/` and have no Pi dependency.
- `engine/` may use `extensions/`, and may use `storage/` only through type-only imports of its contracts (`SessionStore`, `ProviderCatalog`). The concrete stores are injected by `runtime.ts`. `storage/`, `extensions/` and `clients/` do not import each other or anything above them. When a lower layer needs a contract implemented higher up (e.g. tools need `InteractionGate`), define the interface in `shared/` (`shared/interaction.ts`) and inject the implementation.
- Define domain errors in `shared/errors.ts` without HTTP status codes. Map them to status codes in `http/middleware.ts`.
- Keep `shared/` independent of all other runtime modules.

#### Current implementation

- Local vs cloud differences:
  - `http/app.ts` mounts `/settings`, `/providers`, `/mcp` and `/plugins` only in local mode. All MCP management requests and Plugin mutations require authentication.
  - `runtime.ts` assembles settings, providers, user MCP services and user plugins only in local mode. Both modes include global skills from the configured Tewio home. Only local mode includes the user's global prompt templates and saved preferences. Skill lists, command discovery and session startup share resource resolution.
  - Cloud requires an explicit `endpoint` and uses an in-memory model runtime and credential store.
- `engine/pi/` hosts Pi sessions, normalizes events, and tracks message identity, queue delivery and incremental writes. Package discovery uses local paths only.
- `engine/` buffers events for SSE replay. Its HITL gate handles `ask_user_question`. Permission approval remains a stub.
- Data lives in `~/.tewio` (overridable via tewioHome): `tewio.db`, `settings.json`, `models.json`, `auth.json`, `mcp.json`, `plugins.json`, `npm/` and `skills/`. Paths are resolved once in `storage/paths.ts` and injected.
- Prefer Pi's own behavior over reimplementing it:
  - Pi schedules steer and follow-up messages.
  - At the start of each Execution, `McpService` selects enabled servers for its workspace. Pi discovers tools and closes connections at session shutdown. The management UI uses only manual test results.
  - Pi validates model fields.
  - `GET /skills` and session injection both use Pi `loadSkills()`, with priority workspace `.agents/skills` > `~/.tewio/skills` > configured > enabled package skills > builtin.
- `POST /sessions/:id/abort` returns 204 only after the turn ends, extensions shut down and the final persistence completes.
- esbuild compiles Runtime and `@tewio/protocol` together. All packages in the Runtime's `dependencies` are external and loaded by Node. `pnpm deploy --prod` stages `out/dist` and `out/node_modules` for distribution. Electron copies both to `resources/runtime`. Pi resolves its own workers, WASM and SDK assets. CodeMode remains opt-in through Pi extensions.

### Extensions

Tools, Pi `ExtensionFactory` plugins, builtin MCP registrations and builtin skills live in `services/agent-runtime/src/extensions/`. `custom-*` files are examples only and are disabled. See `src/extensions/README.md` for how to add each kind. A new builtin skill must be added to `BUILTIN_SKILL_NAMES`, otherwise it is not copied into `dist/skills/`.

## Project rules

- Follow `.agents/rules/rules.md` for general engineering rules (root-cause fixes, fail-fast error handling, security baseline, comments, and Conventional Commits).
- Commit scopes: `agent-runtime`, `desktop`, `protocol`, and `agents` (for `AGENTS.md`/`.agents/`). Separate multiple scopes with commas; use `agent-runtime` instead of the older `runtime` scope.
- Project skills in `.agents/skills/`: `e2e-first-testing`, `minimal-design-gate`, `structural-fix`.
