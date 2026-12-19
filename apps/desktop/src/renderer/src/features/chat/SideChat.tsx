import { GitBranch, Quote } from 'lucide-react'
import { useStore } from 'zustand'
import type { SidebarViewProps } from '@renderer/shell/contracts'
import { useSessionStore } from '@renderer/stores/session-store'
import { closeTab, sideChatStore } from '@renderer/stores/sidebar-store'
import { toast } from '@renderer/ui/toast'
import { ChatStore } from './chat-store'
import { ChatPage } from './ChatPage'

/** 临时对话随标签保留。保存时复制成普通分支，成功后才释放临时会话。 */
export function SideChat({ tab }: SidebarViewProps): React.JSX.Element {
  const store = sideChatStore(tab.id)
  const sourceId = useSessionStore((s) => s.activeSessionId)
  const saving = useSessionStore((s) => !!s.submittingSessionIds[tab.id])
  const ready = useStore(
    store,
    (s) =>
      !s.isStreaming && !s.submittingSessionIds[tab.id] && s.messages.some((m) => m.type === 'user')
  )
  async function save(): Promise<void> {
    if (!sourceId || saving || !ready) return
    await useSessionStore.getState().forkSession(tab.id)
    await closeTab(sourceId, tab.id)
  }
  const source = tab.kind === 'side-chat' ? `来自「${tab.excerpt}」` : undefined
  const header = (
    <div
      role="group"
      aria-label="侧聊来源与操作"
      className="sticky top-4 z-10 mx-auto flex w-fit max-w-full items-center gap-2 rounded-full bg-surface py-1 pr-1 pl-3.5 text-ui shadow-floating"
    >
      <Quote className="size-3.5 shrink-0 text-fg-muted" />
      <span className="min-w-0 truncate text-fg-secondary" title={source}>
        {source}
      </span>
      <span aria-hidden className="h-3.5 w-px shrink-0 bg-hairline" />
      <button
        type="button"
        className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 font-medium text-fg-secondary enabled:hover:bg-hover enabled:hover:text-fg disabled:cursor-default disabled:opacity-45"
        disabled={!ready || saving}
        onClick={() => void save().catch(toast.error)}
      >
        <GitBranch className="size-3.5" />
        保存为分支
      </button>
    </div>
  )
  return (
    <section aria-label="Side Chat" className="flex min-h-0 flex-1 flex-col" inert={saving}>
      <ChatStore value={store}>
        <ChatPage header={header} />
      </ChatStore>
    </section>
  )
}
