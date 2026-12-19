import { useNavigationStore } from '@renderer/stores/navigation-store'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { shallow } from 'zustand/vanilla/shallow'
import type { SessionSummary } from '@renderer/sdk/runtime-types'
import { useSessionStore } from './session-store'

interface Notification {
  version: string
  unread: boolean
}

// 重命名不改变 updated_at。同一会话再次失败时，新的活动时间会产生新提醒。
function version(session: SessionSummary): string {
  return `${session.status}:${session.updated_at}`
}

/** 只持久化实际发出的后台提醒。标题和任务状态始终取自当前会话摘要。 */
const useNotificationStore = create<{ entries: Record<string, Notification> }>()(
  persist(() => ({ entries: {} }), { name: 'tewio.desktop.notifications' })
)

/** 只在摘要发生变化时判断任务是否在后台，避免切走或重启后补发前台错误。 */
export function trackSessionNotifications(): () => void {
  // 首次加载只恢复已记录的提醒和仍需处理的交互，历史终态无法判断当时是否在后台。
  let initial = true
  return useSessionStore.subscribe((state, previous) => {
    if (state.sessions === previous.sessions) return
    const visibleId =
      useNavigationStore.getState().activePageId === 'chat' ? state.activeSessionId : null
    const prior = new Map(previous.sessions.map((s) => [s.session_id, version(s)]))
    const { entries } = useNotificationStore.getState()
    const next: Record<string, Notification> = {}
    for (const session of state.sessions) {
      const { session_id: id, status } = session
      if (status !== 'failed' && status !== 'waiting_interaction' && status !== 'aborted') continue
      const current = version(session)
      if (entries[id]?.version === current) {
        next[id] = entries[id]
      } else if (
        id !== visibleId &&
        prior.get(id) !== current &&
        (!initial || status === 'waiting_interaction')
      ) {
        next[id] = { version: current, unread: true }
      }
    }
    initial = false
    // 轮询通常只更新运行进度，避免反复写入相同的本地记录。
    if (!shallow(entries, next)) useNotificationStore.setState({ entries: next })
  })
}

export function markRead(ids: Iterable<string>): void {
  const entries = { ...useNotificationStore.getState().entries }
  for (const id of ids) {
    const entry = entries[id]
    if (entry?.unread) entries[id] = { ...entry, unread: false }
  }
  useNotificationStore.setState({ entries })
}

export function useSessionNotifications(): {
  notifications: SessionSummary[]
  unread: Set<string>
} {
  const sessions = useSessionStore((s) => s.sessions)
  const entries = useNotificationStore((s) => s.entries)
  const notifications = sessions.filter((s) => entries[s.session_id]?.version === version(s))
  const unread = new Set(
    notifications.filter((s) => entries[s.session_id]?.unread).map((s) => s.session_id)
  )
  return { notifications, unread }
}
