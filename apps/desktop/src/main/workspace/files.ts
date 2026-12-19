/** 目录树只暴露相对于用户所选工作区的路径。 */
import { readdir } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { dialog } from 'electron'
import type { WorkspaceFileEntry } from '@shared/ipc-contracts'
import { workspaceRoot, existingWorkspacePath } from './path-guard'
const IGNORED_DIRS = new Set(['.git', 'node_modules', '.venv', '__pycache__', 'dist', 'out'])
export async function pickWorkspaceDirectory(): Promise<string | null> {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory', 'createDirectory'],
    title: '选择项目工作目录'
  })
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths[0] ?? null
}

export async function listWorkspaceFiles(
  workspaceDir: string,
  relativePath = ''
): Promise<WorkspaceFileEntry[]> {
  const root = workspaceRoot(workspaceDir)
  const targetDir = await existingWorkspacePath(root, relativePath)
  const dirents = await readdir(targetDir, { withFileTypes: true })
  const entries: WorkspaceFileEntry[] = []

  for (const entry of dirents) {
    if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue
    const path = join(relativePath, entry.name)
    entries.push({
      name: entry.name,
      relativePath: path.split(sep).join('/'),
      isDirectory: entry.isDirectory()
    })
  }

  return entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
    return a.name.localeCompare(b.name)
  })
}
