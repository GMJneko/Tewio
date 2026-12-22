/** 工作区目录与 Git 预览只访问根目录内的资源。独立编辑器另走 local-files。 */
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, resolve, relative, sep } from 'node:path'

export function workspaceRoot(dir: string): string {
  if (typeof dir !== 'string' || !isAbsolute(dir) || dir.includes('\0'))
    throw Error('无效的工作区目录')
  return resolve(dir)
}

async function directoryExists(root: string): Promise<boolean> {
  try {
    return (await stat(root)).isDirectory()
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return false
    throw error
  }
}

/** 保存的目录可能已经移动。仅根目录消失时返回 null，Git 缺失、权限或子路径错误仍上报。 */
export function inWorkspace<Args extends unknown[], T>(
  action: (root: string, ...args: Args) => Promise<T>
): (dir: string, ...args: Args) => Promise<T | null> {
  return async (dir, ...args) => {
    const root = workspaceRoot(dir)
    if (!(await directoryExists(root))) return null
    try {
      return await action(root, ...args)
    } catch (error) {
      // 检查后执行期间仍可能发生重命名。
      if (!(await directoryExists(root))) return null
      throw error
    }
  }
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
