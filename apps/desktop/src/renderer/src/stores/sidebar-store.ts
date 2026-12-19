import { useLayoutStore } from '@renderer/stores/layout-store'
/** 按会话保存标签，资源的存活独立于 React 视图。 */
import { create } from 'zustand'
import type { BrowserPage } from '@shared/ipc-contracts'
import type { OpenTarget, SidebarTab } from '@shared/inspector'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { latestContextUsage } from '@renderer/sdk/event-projection'
import { attachDocument, prepareDocuments, releaseDocument } from './document-store'
import { createSideChatStore, useSessionStore } from './session-store'
import { isConnected, requireClient } from './connection-store'
import { RuntimeApiError } from '@renderer/sdk/runtime-client'

interface Group {
  tabs: SidebarTab[]
  activeId: string | null
  error?: string
}
export const emptyGroup: Group = { tabs: [], activeId: null }
export const useSidebar = create<ReadonlyMap<string, Group>>(() => new Map())
const sideChats = new Map<string, ReturnType<typeof createSideChatStore>>()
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

/** 同一条回复再次打开时复用标签。收起面板、切换主会话都保留独立的草稿和订阅。 */
export function openSideChat(messageId: string, content: string): void {
  const { activeSessionId: session, messages } = useSessionStore.getState()
  if (!session || deleting.has(session) || quitting) return
  useLayoutStore.getState().setInspectorMode('panel')
  opening = opening
    .then(async () => {
      const existing = group(session).tabs.find(
        (tab) => tab.kind === 'side-chat' && tab.messageId === messageId
      )
      if (existing) return selectTab(session, existing.id)
      const boundary = messages.findIndex((message) => message.id === messageId)
      if (boundary < 0) throw Error('找不到临时会话的起始回复')
      const inheritedUsage = latestContextUsage(messages.slice(0, boundary + 1))
      const client = requireClient()
      const branch = await client.forkSession(session, {
        kind: 'ephemeral',
        message_id: messageId,
        initial_message:
          '当前是 Side Chat 模式，仅用于讨论、分析和解答问题。禁止使用任何编辑、写入工具，也禁止通过命令行或其他方式修改工作区。'
      })
      if (!isConnected(client)) throw Error('连接已变更，请重新打开 Side Chat')
      const id = branch.session_id
      sideChats.set(id, createSideChatStore(branch, messageId, inheritedUsage))
      activate(session, {
        kind: 'side-chat',
        id,
        messageId,
        excerpt: content.replace(/\s+/g, ' ').trim().slice(0, 120)
      })
    })
    .catch((error) => report(session, error))
}

export function sideChatStore(id: string) {
  const store = sideChats.get(id)
  if (!store) throw Error('临时会话已关闭')
  return store
}

/** 切换 Runtime 时释放旧进程中的临时会话视图，保留文件、浏览器等其余标签。 */
export function resetSideChats(): void {
  if (!sideChats.size) return
  for (const store of sideChats.values()) store.getState().disconnect()
  sideChats.clear()
  for (const [session, group] of useSidebar.getState()) {
    const tabs = group.tabs.filter((t) => t.kind !== 'side-chat')
    if (tabs.length === group.tabs.length) continue
    const activeId = tabs.some((t) => t.id === group.activeId)
      ? group.activeId
      : (tabs[0]?.id ?? null)
    update(session, { tabs, activeId })
  }
}

export function browserState(page: BrowserPage): void {
  for (const [session, { tabs }] of useSidebar.getState()) {
    if (!tabs.some((t) => t.id === page.tabId)) continue
    update(session, { tabs: tabs.map((t) => (t.id === page.tabId ? { ...t, page } : t)) })
    break
  }
}

async function discardSideChat(id: string): Promise<void> {
  try {
    await requireClient().deleteSession(id)
  } catch (error) {
    // Runtime 可能已经释放了临时会话，此时只需回收本地订阅。
    if (!(error instanceof RuntimeApiError && error.status === 404)) throw error
  }
  sideChats.get(id)?.getState().disconnect()
  sideChats.delete(id)
}

async function release(tab: SidebarTab): Promise<void> {
  if (tab.kind === 'side-chat') await discardSideChat(tab.id)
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
    await opening
    await prepareDocuments()
  } catch (error) {
    quitting = false
    window.alert('保存失败，窗口已保留。请处理未保存的文件后重试。\n' + String(error))
    return false
  }
  // macOS 关闭最后一个窗口和外接 Runtime 都可能保留进程，必须显式丢弃临时对话。
  const results = await Promise.allSettled([...sideChats.keys()].map(discardSideChat))
  const failure = results.find((r) => r.status === 'rejected')
  if (failure)
    window.alert('未能清理全部侧聊，剩余内容将在 Runtime 退出时释放。\n' + String(failure.reason))
  return true
}
