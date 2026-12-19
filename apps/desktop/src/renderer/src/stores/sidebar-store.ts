import { useLayoutStore } from '@renderer/stores/layout-store'
/** 按会话保存标签，资源的存活独立于 React 视图。 */
import { create } from 'zustand'
import type { BrowserPage } from '@shared/ipc-contracts'
import type { OpenTarget, SidebarTab } from '@shared/inspector'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { attachDocument, prepareDocuments, releaseDocument } from './document-store'
import { useSessionStore } from './session-store'

interface Group {
  tabs: SidebarTab[]
  activeId: string | null
  error?: string
}
export const emptyGroup: Group = { tabs: [], activeId: null }
export const useSidebar = create<ReadonlyMap<string, Group>>(() => new Map())
const deleting = new Set<string>()
const closing = new Set<string>()
let quitting = false
let opening = Promise.resolve()

function group(id: string): Group {
  return useSidebar.getState().get(id) ?? emptyGroup
}
function update(id: string, patch: Partial<Group>): void {
  const groups = new Map(useSidebar.getState())
  groups.set(id, { ...group(id), ...patch })
  useSidebar.setState(groups, true)
}
export function report(id: string, error?: unknown): void {
  update(id, {
    error: error === undefined ? undefined : error instanceof Error ? error.message : String(error)
  })
}
export function selectTab(session: string, id: string): void {
  if (group(session).tabs.some((tab) => tab.id === id))
    update(session, { activeId: id, error: undefined })
}

function activate(session: string, tab: SidebarTab): void {
  const { tabs } = group(session)
  const next = tabs.some((t) => t.id === tab.id)
    ? tabs.map((t) => (t.id === tab.id ? tab : t))
    : [...tabs, tab]
  update(session, { tabs: next, activeId: tab.id, error: undefined })
}

export function openTab(target: OpenTarget): void {
  const {
    activeSessionId: session,
    activeWorkspaceDir,
    submittingSessionIds,
    sessions
  } = useSessionStore.getState()
  if (!session || deleting.has(session) || quitting) return
  if (submittingSessionIds[session] && !sessions.some((s) => s.session_id === session)) return
  useLayoutStore.getState().setInspectorMode('panel')
  if (target.kind !== 'file') {
    const found =
      target.kind !== 'browser' && group(session).tabs.find((t) => t.kind === target.kind)
    activate(session, found || { id: crypto.randomUUID(), kind: target.kind })
    return
  }
  // 串行登记首次打开，避免慢路径查询让后来打开的会话获得编辑权。
  opening = opening
    .then(async () => {
      const result = await desktop().resolveFile(
        target.path,
        target.baseDir ?? activeWorkspaceDir ?? undefined
      )
      if (!result.ok) throw Error(result.message)
      const fileKey = result.value
      const jump = target.line ? { line: target.line } : undefined
      const old = group(session).tabs.find((t) => t.kind === 'file' && t.fileKey === fileKey)
      if (old && old.kind === 'file') {
        activate(session, jump ? { ...old, jump } : old)
        return
      }
      const id = crypto.randomUUID()
      await attachDocument(fileKey, id)
      activate(session, { kind: 'file', id, fileKey, displayPath: target.path, jump })
    })
    .catch((error) => report(session, error))
}

export function browserState(page: BrowserPage): void {
  for (const [session, { tabs }] of useSidebar.getState()) {
    if (!tabs.some((t) => t.id === page.tabId)) continue
    update(session, { tabs: tabs.map((t) => (t.id === page.tabId ? { ...t, page } : t)) })
    break
  }
}

async function release(tab: SidebarTab): Promise<void> {
  if (tab.kind === 'file') releaseDocument(tab.fileKey, tab.id)
  if (tab.kind === 'browser') await desktop().browserCommand(tab.id, { type: 'close' })
}

export async function closeTab(session: string, id: string): Promise<void> {
  const tab = group(session).tabs.find((t) => t.id === id)
  if (!tab || quitting || closing.has(id) || deleting.has(session)) return
  closing.add(id)
  try {
    if (tab.kind === 'file') await prepareDocuments(new Set([id]))
    await release(tab)
    const g = group(session)
    const i = g.tabs.findIndex((t) => t.id === id)
    const tabs = g.tabs.filter((t) => t.id !== id)
    const activeId = g.activeId === id ? ((tabs[i] ?? tabs[i - 1])?.id ?? null) : g.activeId
    update(session, { tabs, activeId, error: undefined })
    const wb = useLayoutStore.getState()
    if (
      !tabs.length &&
      useSessionStore.getState().activeSessionId === session &&
      wb.inspectorMode === 'panel'
    )
      wb.setInspectorMode('closed')
  } catch (err) {
    report(session, err)
  } finally {
    closing.delete(id)
  }
}

export async function deleteWithTabs(session: string): Promise<void> {
  if (deleting.has(session) || quitting) throw Error('操作正在进行中')
  deleting.add(session)
  let resume: (() => void) | undefined
  try {
    await opening
    const { tabs } = group(session)
    if (tabs.some((t) => closing.has(t.id))) throw Error('正在关闭标签，请稍后再试')
    resume = await prepareDocuments(new Set(tabs.map((t) => t.id)))
    await useSessionStore.getState().deleteSession(session)
    await Promise.all(tabs.map(release))
    const groups = new Map(useSidebar.getState())
    groups.delete(session)
    useSidebar.setState(groups, true)
  } finally {
    resume?.()
    deleting.delete(session)
  }
}

export async function prepareClose(): Promise<boolean> {
  quitting = true
  try {
    await prepareDocuments()
    return true
  } catch (error) {
    quitting = false
    window.alert('保存失败，窗口已保留。请处理未保存的文件后重试。\n' + String(error))
    return false
  }
}
