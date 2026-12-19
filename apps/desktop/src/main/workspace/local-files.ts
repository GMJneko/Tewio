/** 编辑器访问本地普通文件。规范路径用于锁定同一文件，版本覆盖完整原始字节。 */
import { createHash, randomUUID } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { constants } from 'node:fs'
import { access, open, readFile, realpath, rename, stat, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import type { FileResult, FileSnapshot } from '@shared/ipc-contracts'

type Failure = Extract<FileResult<never>, { ok: false }>
class FileError extends Error {
  constructor(
    readonly code: Failure['code'],
    message: string
  ) {
    super(message)
  }
}

export async function fileResult<T>(operation: () => Promise<T>): Promise<FileResult<T>> {
  try {
    return { ok: true, value: await operation() }
  } catch (error) {
    if (error instanceof FileError) return { ok: false, code: error.code, message: error.message }
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR')
      return { ok: false, code: 'missing', message: '文件不存在或已移动' }
    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS')
      return { ok: false, code: 'denied', message: '没有文件访问权限' }
    return { ok: false, code: 'io', message: '文件操作失败' + (code ? ' (' + code + ')' : '') }
  }
}

function checkPath(path: string): void {
  if (typeof path !== 'string' || !path || path.includes('\0'))
    throw new FileError('invalid', '无效的文件路径')
}
export async function resolveFile(path: string, base?: string): Promise<string> {
  checkPath(path)
  if (/^~[/\\]/.test(path)) path = join(homedir(), path.slice(2))
  if (!isAbsolute(path)) {
    if (!base || typeof base !== 'string' || !isAbsolute(base))
      throw new FileError('invalid', '缺少工作目录')
    path = resolve(base, path)
  }
  const key = await realpath(path)
  if (!(await stat(key)).isFile()) throw new FileError('unsupported', '仅支持普通文件')
  return key
}
function version(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}
async function checkKey(key: string): Promise<void> {
  if ((await resolveFile(key)) !== key)
    throw new FileError('conflict', '文件路径已改变，请重新打开')
}
export async function loadText(key: string): Promise<FileSnapshot> {
  await checkKey(key)
  const bytes = await readFile(key)
  if (bytes.includes(0) || !isUtf8(bytes))
    throw new FileError('unsupported', '无法将二进制或非 UTF-8 文件作为文本编辑')
  return { text: bytes.toString('utf8'), version: version(bytes) }
}

/** 同目录暂存，替换前重新比对版本。保留原权限，避免断开硬链接。 */
export async function saveText(key: string, text: string, expected: string): Promise<string> {
  if (
    typeof text !== 'string' ||
    text.includes('\0') ||
    !text.isWellFormed() ||
    typeof expected !== 'string'
  )
    throw new FileError('invalid', '无效的文本或版本')
  await checkKey(key)
  const original = await stat(key)
  if (original.nlink > 1) throw new FileError('unsupported', '无法安全替换具有多个硬链接的文件')
  await access(key, constants.W_OK)
  const tmp = join(dirname(key), '.tewio-' + randomUUID() + '.tmp')
  const bytes = Buffer.from(text)
  const handle = await open(tmp, 'wx', 0o600)
  let committed = false
  try {
    try {
      await handle.writeFile(bytes)
      await handle.chmod(original.mode & 0o777)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await checkKey(key)
    if (version(await readFile(key)) !== expected)
      throw new FileError('conflict', '磁盘文件已被修改，草稿已保留')
    await rename(tmp, key)
    committed = true
    return version(bytes)
  } finally {
    if (!committed) await unlink(tmp)
  }
}
