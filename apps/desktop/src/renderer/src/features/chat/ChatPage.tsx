import { useEffect, useState, type ReactNode } from 'react'
import { refreshGit, refreshGitOnOpen } from '@renderer/stores/git-store'
import { useWorkspaceStore } from '@renderer/stores/workspace-store'
import { useChatStore } from './chat-store'
import { ConversationView } from './ConversationView'
import { EmptyWelcomeView } from './EmptyWelcomeView'
import { CommandCatalog, useCommandCatalog } from './command-catalog'

export function ChatPage({ header }: { header?: ReactNode }): React.JSX.Element {
  const activeSessionId = useChatStore((s) => s.activeSessionId)
  const selected = useWorkspaceStore((s) => s.selectedWorkspaceDir)
  const workspace = useChatStore((s) => s.activeWorkspaceDir) ?? selected
  const side = useChatStore((s) => !!s.afterMessageId)
  const catalog = useCommandCatalog(workspace)
  const streaming = useChatStore((s) => s.isStreaming)
  // 欢迎页、概览和 Diff 共用当前工作区，避免多个视图在同一帧重复读取。
  useEffect(() => {
    if (side) return
    if (streaming) refreshGitOnOpen(workspace)
    else refreshGit(workspace)
  }, [workspace, streaming, side, activeSessionId])
  useEffect(() => {
    if (side || !workspace) return
    const refresh = (): void => refreshGitOnOpen(workspace)
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [workspace, side])
  const addAttachments = useChatStore((s) => s.addAttachments)
  const [dragging, setDragging] = useState(false)

  // 交互卡片可能临时替换输入框。仅当当前页面可编辑时接受文件。
  function handleDrag(event: React.DragEvent<HTMLDivElement>): void {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    const input = event.currentTarget.querySelector<HTMLTextAreaElement>(
      '[data-chat-input]:enabled:not([readonly])'
    )
    if (event.type === 'drop') {
      setDragging(false)
      if (input) {
        void addAttachments(Array.from(event.dataTransfer.files))
        input.focus()
      }
    } else {
      event.dataTransfer.dropEffect = input ? 'copy' : 'none'
      setDragging(!!input)
    }
  }

  return (
    <div
      className="group/chat relative flex min-h-0 min-w-0 flex-1 flex-col"
      data-chat-view={side ? 'side' : 'main'}
      data-dragging={dragging || undefined}
      onDragOver={handleDrag}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={handleDrag}
    >
      <CommandCatalog value={catalog}>
        {activeSessionId ? <ConversationView header={header} /> : <EmptyWelcomeView />}
      </CommandCatalog>
    </div>
  )
}
