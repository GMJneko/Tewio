import { statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { app } from 'electron'

export interface RuntimeLaunchSpec {
  command: string
  args: string[]
  cwd: string
  env?: Record<string, string>
}

/**
 * 返回 Electron 内置 Node 启动本地 Sidecar 所需的参数。
 * 自定义入口优先。安装包从 resources 加载，开发和预览从工作区 dist 加载。入口缺失时抛错。
 */
export function resolveSidecarLaunchSpec(port: number): RuntimeLaunchSpec {
  const override = process.env.TEWIO_RUNTIME_ENTRY?.trim()
  const cwd =
    override || app.isPackaged
      ? app.getPath('home')
      : resolve(app.getAppPath(), '../../services/agent-runtime')
  const entry = override
    ? resolve(cwd, override)
    : app.isPackaged
      ? join(process.resourcesPath, 'runtime', 'main.js')
      : join(cwd, 'dist', 'main.js')

  if (!statSync(entry, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`Runtime entry not found: ${entry}`)
  }
  return {
    command: process.execPath,
    args: [entry, '--mode', 'local', '--host', '127.0.0.1', '--port', String(port)],
    cwd,
    env: { ELECTRON_RUN_AS_NODE: '1' }
  }
}
