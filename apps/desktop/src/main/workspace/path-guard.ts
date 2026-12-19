/** 工作区目录与 Git 预览只访问根目录内的资源。独立编辑器另走 local-files。 */
import { realpath } from 'node:fs/promises'
import { isAbsolute, resolve, relative, sep } from 'node:path'

export function workspaceRoot(dir: string): string {
  if (typeof dir !== 'string' || !isAbsolute(dir) || dir.includes('\0'))
    throw Error('无效的工作区目录')
  return resolve(dir)
}

function contained(root: string, target: string): string {
  const path = relative(root, target)
  if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep))
    throw Error('路径超出工作区')
  return target
}

/** Git 可以查询已删除文件，只有实际读取磁盘时才检查真实路径。 */
export function workspacePath(root: string, path: string): string {
  if (typeof path !== 'string' || isAbsolute(path) || path.includes('\0'))
    throw Error('无效的工作区相对路径')
  return contained(root, resolve(root, path))
}
export async function existingWorkspacePath(root: string, path: string): Promise<string> {
  const target = workspacePath(root, path)
  return contained(await realpath(root), await realpath(target))
}
