import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, symlink, rm, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { getGitFileDiff } from './git'

it('bounds untracked previews, rejects paths outside the workspace and still diffs deletions', async () => {
  const run = await mkdtemp(join(tmpdir(), 'tewio-diff-'))
  try {
    const root = join(run, 'repo')
    await mkdir(root)
    const git = (...args: string[]): void => {
      execFileSync('git', args, { cwd: root })
    }
    git('init', '-q')
    const file = join(root, 'example.txt')
    await writeFile(file, 'a'.repeat(300 * 1024))
    expect(await getGitFileDiff(root, 'example.txt')).toBe('+' + 'a'.repeat(256 * 1024))
    const outside = join(run, 'outside.txt')
    await writeFile(outside, 'private')
    await symlink(outside, join(root, 'alias'))
    await expect(getGitFileDiff(root, 'alias')).rejects.toThrow('超出工作区')
    await expect(getGitFileDiff(root, '../outside.txt')).rejects.toThrow('超出工作区')
    await writeFile(file, 'tracked\n')
    git('add', 'example.txt')
    await unlink(file)
    expect(await getGitFileDiff(root, 'example.txt')).toContain('-tracked')
  } finally {
    await rm(run, { recursive: true, force: true })
  }
})
