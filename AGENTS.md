# AGENTS.md

Repository-wide instructions for coding agents working on Tewio.

## Overview

Tewio (The Enterprise Workspace for Intelligent Organizations) supports local and cloud modes. It is a pnpm monorepo with three packages:

- `apps/desktop` (`@tewio/desktop`): an Electron app built with electron-vite, React 19, Zustand and Tailwind 4.
- `services/agent-runtime` (`@tewio/agent-runtime`): a TypeScript HTTP + SSE service built on Hono. It hosts Pi Agent (`@earendil-works/pi-coding-agent`) in-process and stores data with `node:sqlite` (WAL).
- `packages/protocol` (`@tewio/protocol`): the shared API, event and transcript contracts, written with Zod. It is consumed as TS source (`exports` points at `src/index.ts`) and has no build step.

The design docs are written in Chinese: `docs/architecture.md`, `docs/agent-runtime/agent-runtime-design.md` and `docs/desktop/desktop-frontend-design.md`. Read the runtime design doc before changing session or stream consistency (snapshot, `run_id`, `Last-Event-ID` replay).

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

The renderer talks to the runtime over HTTP/SSE through `src/renderer/src/sdk/`: `runtime-client`, `sse-parser`, and `event-projection`, which projects `AgentEvent`s into UI state. Main and renderer share IPC contracts in `src/shared/ipc-contracts.ts`. The renderer is organized into `shell/` (workbench layout plus registries), `features/*` and `stores/` (Zustand).

### Runtime layering (`services/agent-runtime/src`)

`main.ts` starts the HTTP server. `runtime.ts` assembles the services and their dependencies.

#### Dependency rules

- Outside `http/`, only composition roots may import the HTTP layer. Keep business logic independent of HTTP transport details.
- Define domain errors in `shared/errors.ts` without HTTP status codes. Map them to status codes in `http/middleware.ts`.
- Keep `shared/` independent of higher-level runtime modules. Keep `engine/`, `storage/` and `extensions/` loosely coupled.

#### Current implementation

- Local vs cloud differences are confined to three places:
  - route mounting in `http/app.ts`; `/settings` and `/providers` are mounted in local mode only.
  - cloud requires an explicit `endpoint`.
  - cloud uses an in-memory `ModelRuntime`/credential store (in `SessionService` + `PiHost`).
- `engine/` adapts Pi:
  - `pi-host` creates sessions and publishes the model catalog.
  - `pi-event-mapper` maps Pi events to normalized dotted `session.*` `AgentEvent`s from `@tewio/protocol`.
  - `session-stream` buffers events for SSE reconnect replay.
  - `interaction-gate` is the unified HITL gate. `ask_user_question` is wired to it; permission approval is only stubbed.
- Data lives in `~/.tewio` (overridable via tewioHome): `tewio.db`, `settings.json`, `models.json`, `auth.json` and `skills/`. Paths are resolved once in `storage/paths.ts` and injected.
- Prefer Pi's own behavior over reimplementing it:
  - Pi schedules steer and follow-up messages.
  - Pi validates model fields.
  - `GET /skills` and session injection both use Pi `loadSkills()`, with priority workspace `.agents/skills` > `~/.tewio/skills` > configured > builtin.
- `POST /sessions/:id/abort` returns 204 only after the turn ends, extensions shut down and the final persistence completes.
- The bundled build stubs out Bun APIs, Photon, QuickJS WASI, Koffi and the native clipboard. Features that depend on them are not available in `dist/`.

### Extensions

Tools, Pi `ExtensionFactory` plugins, MCP configs and builtin skills live in `services/agent-runtime/src/extensions/`. `custom-*` files are examples only and are disabled. See `src/extensions/README.md` for how to add each kind. A new builtin skill must be added to `BUILTIN_SKILL_NAMES`, otherwise it is not copied into `dist/skills/`.

## Project rules (from `.agents/rules/rules.md`)

- **Fail fast, no silent fallbacks.**
  - No empty `catch`, and no log-and-continue.
  - Do not convert errors to `null`/empty/fake success.
  - Only catch to do a designed recovery, wrap with `cause`, add context and rethrow, or clean up.
  - Adding a fallback is a product decision. Ask the user first, and test any fallback that is added.
- Fix root causes. Refactors, multi-module edits and interface changes needed to fix a root cause are in scope. If the user's design looks wrong, raise it and propose an alternative before implementing.
- Validate external input at system boundaries. Keep local services bound to localhost. Never use `eval` or string-built shell commands. Keep secrets in env vars or gitignored files.
- Follow existing conventions, and do not add parallel tooling. Do not leave commented-out code.
- **Comments:** Explain non-obvious decisions, constraints, invariants and edge cases. Do not restate the code.
  - For bug fixes, explain the root cause when it is not apparent from the code.
  - Add doc comments when the contract of a public API or exported declaration is not clear from its name and signature.
  - Match the language and style of nearby comments. Update or remove stale comments as part of the change.
- Commits use Conventional Commits, `type(scope): description` with a lowercase description. Scopes in use include `agent-runtime`, `runtime`, `desktop` and `protocol`.
- Project skills in `.agents/skills/`:
  - `e2e-first-testing`: prefer E2E scenarios through the production path, with test doubles only at external boundaries.
  - `minimal-design-gate`
  - `structural-fix`: name the defect class and sweep for every instance of it.
