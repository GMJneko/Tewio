/** Git 摘要与文件 Diff。未跟踪文件只读取预览所需的字节。 */
import { open, stat } from 'node:fs/promises'
import { workspaceRoot, workspacePath, existingWorkspacePath } from './path-guard'
import type { GitFileChange, GitWorkspaceSummary } from '@shared/ipc-contracts'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const execFileAsync = promisify(execFile)
const MAX_PREVIEW_BYTES = 256 * 1024
async function runGit(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--literal-pathspecs', ...args], {
    env: { ...process.env, LC_ALL: 'C' },
    cwd,
    maxBuffer: 4 * 1024 * 1024
  })
  return stdout
}

export async function getGitSummary(workspaceDir: string): Promise<GitWorkspaceSummary> {
  const root = workspaceRoot(workspaceDir)
  try {
    const inside = (await runGit(root, ['rev-parse', '--is-inside-work-tree'])).trim()
    if (inside !== 'true') {
      return { isGitRepo: false, branch: null, files: [], totalAdditions: 0, totalDeletions: 0 }
    }
  } catch (err) {
    if (!(
      err instanceof Error &&
      'stderr' in err &&
      String(err.stderr).includes('not a git repository')
    ))
      throw err
    return { isGitRepo: false, branch: null, files: [], totalAdditions: 0, totalDeletions: 0 }
  }

  const branch = (await runGit(root, ['branch', '--show-current'])).trim() || null
  // NUL 分隔保留中文、空格和换行。禁用重命名折叠，使状态和逐文件差异使用同一组路径。
  const statusMap = new Map<string, string>()
  const porcelain = await runGit(root, ['status', '--porcelain=v1', '--no-renames', '-z', '-uall'])
  for (const record of porcelain.split('\0')) {
    if (record) statusMap.set(record.slice(3), record.slice(0, 2).trim())
  }
  const statsMap = new Map<string, { additions: number; deletions: number }>()
  for (const args of [[], ['--cached']]) {
    const out = await runGit(root, ['diff', ...args, '--no-renames', '--numstat', '-z'])
    for (const row of out.split('\0')) {
      if (!row) continue
      const [added, removed, ...path] = row.split('\t')
      const filePath = path.join('\t')
      const prev = statsMap.get(filePath) ?? { additions: 0, deletions: 0 }
      statsMap.set(filePath, {
        additions: prev.additions + (added === '-' ? 0 : Number(added)),
        deletions: prev.deletions + (removed === '-' ? 0 : Number(removed))
      })
    }
  }
  const allPaths = new Set([...statusMap.keys(), ...statsMap.keys()])
  const files: GitFileChange[] = []
  let totalAdditions = 0
  let totalDeletions = 0

  for (const filePath of Array.from(allPaths).sort()) {
    const stat = statsMap.get(filePath) ?? { additions: 0, deletions: 0 }
    totalAdditions += stat.additions
    totalDeletions += stat.deletions
    files.push({
      path: filePath,
      status: statusMap.get(filePath) ?? 'M',
      additions: stat.additions,
      deletions: stat.deletions
    })
  }

  return {
    isGitRepo: true,
    branch,
    files,
    totalAdditions,
    totalDeletions
  }
}

export async function getGitFileDiff(workspaceDir: string, filePath: string): Promise<string> {
  const root = workspaceRoot(workspaceDir)
  if (!filePath) throw Error('缺少 Git 文件路径')
  workspacePath(root, filePath)
  const unstaged = await runGit(root, ['diff', '--no-renames', '--', filePath])
  const staged = await runGit(root, ['diff', '--cached', '--no-renames', '--', filePath])
  const combined = [staged.trimEnd(), unstaged.trimEnd()].filter(Boolean).join('\n')
  if (combined) return combined
  const untracked = await runGit(root, [
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
    '--',
    filePath
  ])
  if (!untracked) return ''

  const path = await existingWorkspacePath(root, filePath)
  if (!(await stat(path)).isFile()) throw Error('只能预览普通文件')
  const file = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(MAX_PREVIEW_BYTES)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    return buffer
      .toString('utf8', 0, offset)
      .split('\n')
      .map((line) => `+${line}`)
      .join('\n')
  } finally {
    await file.close()
  }
}
