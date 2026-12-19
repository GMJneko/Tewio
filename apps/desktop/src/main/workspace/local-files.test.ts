/** Exercise actual disk writes, including short reads, concurrent writers and invalid encodings. */
import {
  mkdtemp,
  readFile,
  writeFile,
  rm,
  symlink,
  stat,
  chmod,
  unlink,
  readdir
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { fileResult, resolveFile, loadText, saveText } from './local-files'

it('edits the full file via its canonical path and refuses a stale write', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tewio-editor-'))
  try {
    const path = join(dir, '笔记.txt')
    const alias = join(dir, 'alias.txt')
    const original = '\uFEFF' + 'x'.repeat(300 * 1024) + '\r\n尾行'
    await writeFile(path, original)
    await chmod(path, 0o640)
    await symlink(path, alias)
    const key = await resolveFile('alias.txt', dir)
    expect(key).toBe(await resolveFile(path))
    const first = await loadText(key)
    expect(first.text).toBe(original)
    const saved = await saveText(key, first.text + '!', first.version)
    expect(await loadText(key)).toEqual({ text: original + '!', version: saved })
    if (process.platform !== 'win32') expect((await stat(key)).mode & 0o777).toBe(0o640)
    await writeFile(path, 'external')
    expect(await fileResult(() => saveText(key, 'stale', saved))).toMatchObject({
      ok: false,
      code: 'conflict'
    })
    expect(await readFile(path, 'utf8')).toBe('external')
    expect((await readdir(dir)).length).toBe(2)
    await unlink(path)
    expect(await fileResult(() => saveText(key, 'stale', saved))).toMatchObject({
      ok: false,
      code: 'missing'
    })
    await writeFile(path, Buffer.from([0xff, 0xfe]))
    expect(await fileResult(() => loadText(key))).toMatchObject({ ok: false, code: 'unsupported' })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
