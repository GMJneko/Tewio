/** 每个规范路径只有一个编辑者。其他标签保留独立磁盘快照，只有手动刷新才更新。 */
import { create } from 'zustand'
import type { FileResult, FileSnapshot } from '@shared/ipc-contracts'
import { desktop } from '@renderer/sdk/desktop-bridge'

import { useGitStore, refreshGit } from './git-store'

type Failure = Extract<FileResult<never>, { ok: false }>
interface DocumentState {
  snapshots: ReadonlyMap<string, FileSnapshot>
  diskVersion: string
  draft?: string
  saving?: boolean
  saved?: boolean
  error?: Failure
  frozen?: boolean
}
type Files = ReadonlyMap<string, DocumentState>
export const useDocuments = create<Files>(() => new Map())
const saves = new Map<string, Promise<void>>()
const timers = new Map<string, ReturnType<typeof setTimeout>>()
const get = (key: string): DocumentState | undefined => useDocuments.getState().get(key)
function put(key: string, doc?: DocumentState): void {
  const files = new Map(useDocuments.getState())
  if (doc) files.set(key, doc)
  else files.delete(key)
  useDocuments.setState(files, true)
}
export function editor(doc: DocumentState): string {
  return doc.snapshots.keys().next().value!
}

export async function attachDocument(key: string, id: string): Promise<void> {
  const before = get(key)
  const result = await desktop().readFile(key)
  if (!result.ok) throw Error(result.message)
  const snapshot = result.value
  const doc = get(key)
  put(key, {
    ...doc,
    snapshots: new Map(doc?.snapshots).set(id, snapshot),
    diskVersion: doc && doc.diskVersion !== before?.diskVersion ? doc.diskVersion : snapshot.version
  })
}
// 仅由用户明确放弃失败的草稿时调用，其他预览重新读盘后才能接手。
export function discardDraft(key: string, id: string): void {
  const doc = get(key)
  if (!doc || doc.saving || doc.frozen || editor(doc) !== id || !doc.error) return
  stopTimer(key)
  put(key, { snapshots: doc.snapshots, diskVersion: '' })
}

export function releaseDocument(key: string, id: string): void {
  const doc = get(key)
  if (!doc) return
  const snapshots = new Map(doc.snapshots)
  snapshots.delete(id)
  if (editor(doc) === id) {
    stopTimer(key)
    put(key, snapshots.size ? { snapshots, diskVersion: doc.diskVersion } : undefined)
  } else put(key, { ...doc, snapshots })
}
function stopTimer(key: string): void {
  clearTimeout(timers.get(key))
  timers.delete(key)
}

export async function refreshDocument(key: string, id: string, discard = false): Promise<void> {
  const before = get(key)
  if (!before?.snapshots.has(id)) return
  if (
    editor(before) === id &&
    (before.saving || before.frozen || (!discard && before.draft !== undefined))
  )
    return
  const result = await desktop().readFile(key)
  if (!result.ok) throw Error(result.message)
  const doc = get(key)
  if (!doc || doc.snapshots.get(id) !== before.snapshots.get(id)) return
  if (doc.diskVersion !== before.diskVersion && result.value.version !== doc.diskVersion) return
  if (editor(doc) === id && (doc.frozen || doc.saving || doc.draft !== before.draft)) return
  const snapshots = new Map(doc.snapshots).set(id, result.value)
  if (editor(doc) === id) {
    stopTimer(key)
    put(key, { snapshots, diskVersion: result.value.version })
  } else put(key, { ...doc, snapshots, diskVersion: result.value.version })
}

export function editDocument(key: string, id: string, text: string): void {
  const doc = get(key)
  if (!doc || editor(doc) !== id || doc.frozen) return
  const snapshot = doc.snapshots.get(id)!
  if (doc.diskVersion !== snapshot.version && doc.draft === undefined) return
  stopTimer(key)
  const draft = !doc.saving && text === snapshot.text ? undefined : text
  put(key, { ...doc, draft, error: draft === undefined ? undefined : doc.error })
  if (draft !== undefined && !doc.error)
    timers.set(
      key,
      setTimeout(() => {
        void flushDocument(key)
      }, 400)
    )
}

/** 同一文件只允许一个在途写入，按返回版本继续提交后续输入，保存中撤销也不能丢失。 */
async function writeChanges(key: string): Promise<void> {
  let doc = get(key)
  while (doc && doc.draft !== undefined) {
    const owner = editor(doc)
    const text = doc.draft
    const expected = doc.snapshots.get(owner)!.version
    put(key, { ...doc, saving: true, error: undefined })
    let result: FileResult<string>
    try {
      result = await desktop().saveFile(key, text, expected)
    } catch (err) {
      result = { ok: false, code: 'io', message: String(err) }
    }
    doc = get(key)
    if (!doc || editor(doc) !== owner) return
    if (!result.ok) {
      put(key, {
        ...doc,
        saving: false,
        error: result,
        diskVersion: result.code === 'conflict' || result.code === 'missing' ? '' : doc.diskVersion
      })
      return
    }
    const dir = useGitStore.getState().dir
    if (dir && key.startsWith(dir)) refreshGit(dir)
    const version = result.value
    const snapshots = new Map(doc.snapshots).set(owner, { text, version })
    doc = {
      ...doc,
      snapshots,
      diskVersion: version,
      saved: true,
      draft: doc.draft === text ? undefined : doc.draft,
      saving: false
    }
    put(key, doc)
  }
}
export function flushDocument(key: string): Promise<void> {
  stopTimer(key)
  const running = saves.get(key)
  if (running) return running
  const task = writeChanges(key).finally(() => saves.delete(key))
  saves.set(key, task)
  return task
}

/** 关闭前冻结目标编辑者。调用方在取消或删除失败时恢复输入。 */
export async function prepareDocuments(ids?: Set<string>): Promise<() => void> {
  const entries = [...useDocuments.getState()].filter(([, doc]) => !ids || ids.has(editor(doc)))
  if (entries.some(([, doc]) => doc.frozen)) throw Error('正在保存，请稍后再试')
  const resume = (): void => {
    for (const [key, initial] of entries) {
      const doc = get(key)
      if (doc && editor(doc) === editor(initial)) put(key, { ...doc, frozen: false })
    }
  }
  for (const [key, doc] of entries) put(key, { ...doc, frozen: true })
  await Promise.all(entries.map(([key]) => flushDocument(key)))
  for (const [key] of entries) {
    const doc = get(key)
    if (doc?.error || doc?.draft !== undefined) {
      resume()
      throw Error(key + ' · ' + (doc.error?.message ?? '文件尚未保存'))
    }
  }
  return resume
}
