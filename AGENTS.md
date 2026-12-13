# AGENTS.md

Repository-wide instructions for coding agents working on Tewio.

## Overview

Tewio (The Enterprise Workspace for Intelligent Organizations) supports local and cloud modes. It is a pnpm monorepo with three packages:

- `apps/desktop` (`@tewio/desktop`): an Electron app built with electron-vite, React 19, Zustand and Tailwind 4.
- `services/agent-runtime` (`@tewio/agent-runtime`): a TypeScript HTTP + SSE service built on Hono. It hosts Pi Agent (`@earendil-works/pi-coding-agent`) in-process and stores data with `node:sqlite` (WAL).
- `packages/protocol` (`@tewio/protocol`): the shared API, event and transcript contracts, written with Zod. It is consumed as TS source (`exports` points at `src/index.ts`) and has no build step.

The design docs are written in Chinese: `docs/architecture.md`, `docs/agent-runtime/agent-runtime-design.md` and `docs/desktop/desktop-frontend-design.md`. Read the runtime design doc before changing session or stream consistency (snapshot, `run_id`, `Last-Event-ID` replay).

The directory trees live in the design docs only: the package level in `architecture.md` §5, and the module level in the runtime design doc §2 and the desktop design doc §5.1. They stop at directories; describe a single file's responsibility in its own doc comment. When a change adds, removes, renames or moves a module directory, or changes a layer's responsibility or dependency direction, update the matching tree (and the dependency rules below) in the same change.

## Commands (run from the repo root)

```bash
pnpm dev                  # desktop app; spawns the runtime sidecar automatically
pnpm dev:runtime          # runtime only (tsx watch)
pnpm dev:desktop:attach   # desktop attached to an external runtime at 127.0.0.1:8765 (TEWIO_RUNTIME_URL)
pnpm typecheck            # protocol + runtime + desktop
pnpm lint                 # ESLint (desktop only)
pnpm format               # Prettier (desktop only)
pnpm check                # lint + typecheck
pnpm test                 # runtime tests, then desktop tests (vitest run)
pnpm build:runtime        # esbuild single-file bundle -> services/agent-runtime/dist/main.js (+ dist/skills/)
pnpm build:desktop        # build:runtime, then desktop typecheck + electron-vite build
```

To run a single test file or test name:

```bash
pnpm --filter @tewio/agent-runtime exec vitest run tests/e2e/runtime.e2e.test.ts -t "<name>"
pnpm --filter @tewio/desktop exec vitest run src/renderer/src/stores/session-store.test.ts
```

Runtime tests are mainly E2E (`tests/e2e/`, 15s timeout). Desktop tests are unit tests matching `src/**/*.test.ts`, with `@renderer` and `@shared` aliases.

The two packages use different Prettier styles. `services/agent-runtime` uses 4-space indentation, and `apps/desktop` uses 2-space indentation. Each package has its own `.prettierrc.yaml`/`.editorconfig`.

## Architecture

### Desktop ↔ runtime

The Electron main process (`src/main/sidecar/`) spawns the runtime as a sidecar with `--mode local --host 127.0.0.1 --port N`, using Electron's Node (`ELECTRON_RUN_AS_NODE=1`). `runtime-locator.ts` resolves the launch target in this order:

1. `TEWIO_RUNTIME_ENTRY`
2. the packaged `resources/runtime/main.js`
3. `dist/main.js`, if it is newer than the runtime and protocol sources
4. `src/main.ts` via `tsx`

The renderer talks to the runtime over HTTP/SSE through `src/renderer/src/sdk/`: `runtime-client`, `sse-parser`, and `event-projection`, which projects `AgentEvent`s into UI state. Main and renderer share IPC contracts in `src/shared/ipc-contracts.ts`.

### Desktop layering (`apps/desktop/src`)

The renderer (`renderer/src/`) is split into `app/` (composition root), `shell/` (workbench layout and registries), `features/*` (business modules), `stores/` (Zustand), `sdk/` (runtime communication) and `ui/` (business-free components). The full rules are in `docs/desktop/desktop-frontend-design.md` §4 and §5.

#### Dependency rules

These are enforced by `no-restricted-imports` in `eslint.config.mjs`; `app/` is exempt.

- `shell/` must not import `features/*`.
- `features/<x>/` may import `shell/contracts`, `stores`, `sdk`, `ui` and `shared`, but not other features or shell implementation files. Move logic shared between features down into `ui/` (pure UI) or `stores/`/`sdk/` (data).
- `stores/` may import `sdk` and `shared`, but not React, `ui`, `shell` (including `shell/contracts`) or `features`. Types that both `shell` and `stores` need (e.g. `InspectorDetailDescriptor`) live in `src/shared/`.
- `sdk/` may import `@tewio/protocol` and `shared`, but not React, `stores` or any layer above.
- `ui/` must not import `stores`, `sdk`, `shell` or `features`.
- `main/` must not import `renderer/` or `preload/`.
- `app/bootstrap.ts` is the only place that registers contributions. A new page or inspector widget is a new feature directory plus one `register` call there; `shell/` does not change.

#### Styling

- Design tokens live in `app/styles/tokens.css`. Use semantic font sizes (`text-caption/ui/body/code/heading/display`) and semantic colors.
- Lint rejects hard-coded hex colors in `className`, arbitrary pixel font sizes (`text-[11px]`) and Tailwind's default font sizes (`text-xs`…`text-xl`).

### Runtime layering (`services/agent-runtime/src`)

`main.ts` starts the HTTP server. `runtime.ts` is the composition root: it creates the stores, `PiHost` and the services, and wires them together.

#### Dependency rules

- Layers from high to low: `http` > `services` > `engine` > `extensions` / `storage` / `clients` > `shared`. A layer may depend only on lower layers, and may skip layers (e.g. `http` → `shared`); it must never depend on its own level's siblings or on a higher layer. Only the composition roots (`main.ts`, `runtime.ts`) may import across all layers; nothing else imports `http/`.
- `services/` is the use-case layer (`SessionService`, `ProviderService`, `SettingsService`, `SkillService`, `PluginService`). It orchestrates the lower layers and is exposed to HTTP as `RuntimeServices`. Business logic goes here, not in routes, and stays independent of HTTP transport details.
- `engine/` may use `extensions/`, and may use `storage/` only through type-only imports of its contracts (`SessionStore`, `ProviderCatalog`). The concrete stores are injected by `runtime.ts`. `storage/`, `extensions/` and `clients/` do not import each other or anything above them. When a lower layer needs a contract implemented higher up (e.g. tools need `InteractionGate`), define the interface in `shared/` (`shared/interaction.ts`) and inject the implementation.
- Define domain errors in `shared/errors.ts` without HTTP status codes. Map them to status codes in `http/middleware.ts`.
- Keep `shared/` independent of all other runtime modules.

#### Current implementation

- Local vs cloud differences:
  - route mounting in `http/app.ts`; `/settings`, `/providers` and `/plugins` are mounted in local mode only. Plugin mutations require authentication.
  - `runtime.ts` only assembles the user plugin service locally. `engine/pi-packages` uses Pi's package manager, never remote sources during discovery.
  - cloud requires an explicit `endpoint`.
  - cloud uses an in-memory `ModelRuntime`/credential store (in `SessionService` + `PiHost`).
- `engine/` adapts Pi:
  - `pi-host` creates sessions and publishes the model catalog.
  - `pi-event-mapper` maps Pi events to normalized dotted `session.*` `AgentEvent`s from `@tewio/protocol`.
  - `session-stream` buffers events for SSE reconnect replay.
  - `interaction-gate` is the unified HITL gate. `ask_user_question` is wired to it; permission approval is only stubbed.
- Data lives in `~/.tewio` (overridable via tewioHome): `tewio.db`, `settings.json`, `models.json`, `auth.json`, `plugins.json`, `npm/` and `skills/`. Paths are resolved once in `storage/paths.ts` and injected.
- Prefer Pi's own behavior over reimplementing it:
  - Pi schedules steer and follow-up messages.
  - Pi validates model fields.
  - `GET /skills` and session injection both use Pi `loadSkills()`, with priority workspace `.agents/skills` > `~/.tewio/skills` > configured > enabled package skills > builtin.
- `POST /sessions/:id/abort` returns 204 only after the turn ends, extensions shut down and the final persistence completes.
- The bundled build stubs out Bun APIs, Photon, QuickJS WASI, Koffi and the native clipboard. Features that depend on them are not available in `dist/`.

### Extensions

Tools, Pi `ExtensionFactory` plugins, MCP configs and builtin skills live in `services/agent-runtime/src/extensions/`. `custom-*` files are examples only and are disabled. See `src/extensions/README.md` for how to add each kind. A new builtin skill must be added to `BUILTIN_SKILL_NAMES`, otherwise it is not copied into `dist/skills/`.

## Project rules

This is a summary. The full text is in `.agents/rules/rules.md`, which is authoritative if the two disagree.

- **Fail fast, no silent fallbacks.**
  - No empty `catch`, and no log-and-continue.
  - Do not convert errors to `null`/empty/fake success.
  - Only catch to do a designed recovery, wrap with `cause`, add context and rethrow, or clean up.
  - Adding a fallback is a product decision. Ask the user first, and test any fallback that is added.
- Fix root causes. Refactors, multi-module edits and interface changes needed to fix a root cause are in scope. If the user's design looks wrong, raise it and propose an alternative before implementing.
- Validate external input at system boundaries. Keep local services bound to localhost. Never use `eval`, string-built shell commands or string-built SQL. Keep secrets in env vars or gitignored files.
- Follow existing conventions, and do not add parallel tooling. Do not leave commented-out code.
- **Comments:** Lead doc comments with purpose and behavior. Design rationale and caveats supplement that description, never replace it.
  - **Classes and modules:** Describe their responsibility, what they manage and how callers use them.
  - **Methods and functions:** Describe the operation, its return value, and any relevant side effects or error conditions.
  - **Inline comments:** Explain why non-obvious decisions, constraints, invariants or edge cases require special handling. Do not narrate the code line by line.
  - For bug fixes, explain the root cause when it is not apparent from the code.
  - Add doc comments when the contract of a public API or exported declaration is not clear from its name and signature.
  - Match the language and style of nearby comments. Update or remove stale comments as part of the change.
- Commits use Conventional Commits, `type(scope)!: description` with a lowercase description.
  - Scopes: `agent-runtime`, `desktop`, `protocol`, and `agents` for `AGENTS.md`/`.agents/`. Separate multiple scopes with commas. Older history uses `runtime`; use `agent-runtime` instead.
  - Use `!` only for breaking changes, and describe the impact in a `BREAKING CHANGE:` footer.
- Project skills in `.agents/skills/`:
  - `e2e-first-testing`: prefer E2E scenarios through the production path, with test doubles only at external boundaries.
  - `minimal-design-gate`
  - `structural-fix`: name the defect class and sweep for every instance of it.
