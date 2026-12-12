import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { app } from 'electron'

export interface RuntimeLaunchSpec {
  command: string
  args: string[]
  cwd: string
  env?: Record<string, string>
}

function findAgentRuntimeDir(): string | null {
  const candidates = [process.cwd(), app.getAppPath(), __dirname]
  for (const start of candidates) {
    let current = resolve(start)
    for (let depth = 0; depth < 8; depth += 1) {
      const target = join(current, 'services', 'agent-runtime')
      if (existsSync(join(target, 'package.json'))) {
        return target
      }
      const parent = dirname(current)
      if (parent === current) break
      current = parent
    }
  }
  return null
}

function getLatestMtimeMs(targetPath: string): number {
  let stat
  try {
    stat = statSync(targetPath)
  } catch {
    return 0
  }
  if (!stat.isDirectory()) return stat.mtimeMs

  let latest = stat.mtimeMs
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    const childMs = getLatestMtimeMs(join(targetPath, entry.name))
    if (childMs > latest) latest = childMs
  }
  return latest
}

function isBuiltBundleFresh(runtimeDir: string, bundlePath: string): boolean {
  let bundleMtimeMs: number
  try {
    bundleMtimeMs = statSync(bundlePath).mtimeMs
  } catch {
    return false
  }

  const inputs = [
    join(runtimeDir, 'src'),
    join(runtimeDir, 'package.json'),
    join(runtimeDir, 'scripts', 'build.ts'),
    join(runtimeDir, '..', '..', 'packages', 'protocol', 'src'),
    join(runtimeDir, '..', '..', 'packages', 'protocol', 'package.json')
  ]
  for (const inputPath of inputs) {
    if (getLatestMtimeMs(inputPath) > bundleMtimeMs) {
      return false
    }
  }
  return true
}

/**
 * Resolve the executable command and arguments for spawning the local TypeScript/Node Sidecar.
 *
 * - Packaged Electron builds run the bundled `resources/runtime/main.js` using Electron's embedded
 *   Node runtime (`ELECTRON_RUN_AS_NODE=1`) — zero external Node/Python/CLI dependencies.
 * - Local development prefers a fresh pre-built `dist/main.js` bundle (~1s cold start) and
 *   automatically falls back to loading `src/main.ts` via `tsx` when sources are newer.
 */
export function resolveSidecarLaunchSpec(port: number): RuntimeLaunchSpec {
  const runtimeArgs = ['--mode', 'local', '--host', '127.0.0.1', '--port', String(port)]
  const overrideEntry = process.env.TEWIO_RUNTIME_ENTRY?.trim()
  if (overrideEntry) {
    return {
      command: process.execPath,
      args: [overrideEntry, ...runtimeArgs],
      cwd: app.getPath('home'),
      env: { ELECTRON_RUN_AS_NODE: '1' }
    }
  }

  const packagedEntry = join(process.resourcesPath ?? '', 'runtime', 'main.js')
  if (app.isPackaged && existsSync(packagedEntry)) {
    return {
      command: process.execPath,
      args: [packagedEntry, ...runtimeArgs],
      cwd: app.getPath('home'),
      env: { ELECTRON_RUN_AS_NODE: '1' }
    }
  }

  const runtimeDir = findAgentRuntimeDir()
  if (!runtimeDir) {
    throw new Error(
      'Unable to locate services/agent-runtime directory. Set TEWIO_RUNTIME_URL to connect to an external runtime.'
    )
  }

  const builtEntry = join(runtimeDir, 'dist', 'main.js')
  if (isBuiltBundleFresh(runtimeDir, builtEntry)) {
    return {
      command: process.execPath,
      args: [builtEntry, ...runtimeArgs],
      cwd: runtimeDir,
      env: { ELECTRON_RUN_AS_NODE: '1' }
    }
  }

  const entry = join(runtimeDir, 'src', 'main.ts')
  return {
    command: process.execPath,
    args: ['--import', 'tsx', entry, ...runtimeArgs],
    cwd: runtimeDir,
    env: { ELECTRON_RUN_AS_NODE: '1' }
  }
}
