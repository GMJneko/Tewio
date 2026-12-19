import { useEffect, useState } from 'react'
import { refreshGit, refreshGitOnOpen } from '@renderer/stores/git-store'
import { useWorkspaceStore } from '@renderer/stores/workspace-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { ConversationView } from './ConversationView'
import { EmptyWelcomeView } from './EmptyWelcomeView'
import { CommandCatalog, useCommandCatalog } from './command-catalog'

export function ChatPage(): React.JSX.Element {
  const activeSessionId = useSessionStore((s) => s.activeSessionId)
  const selected = useWorkspaceStore((s) => s.selectedWorkspaceDir)
  const workspace = useSessionStore((s) => s.activeWorkspaceDir) ?? selected
  const catalog = useCommandCatalog(workspace)
  const streaming = useSessionStore((s) => s.isStreaming)
  // 欢迎页、概览和 Diff 共用当前工作区，避免多个视图在同一帧重复读取。
  useEffect(() => {
    if (streaming) refreshGitOnOpen(workspace)
    else refreshGit(workspace)
  }, [workspace, streaming])
  const addAttachments = useSessionStore((s) => s.addAttachments)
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
      data-dragging={dragging || undefined}
      onDragOver={handleDrag}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={handleDrag}
    >
      <CommandCatalog value={catalog}>
        {activeSessionId ? <ConversationView /> : <EmptyWelcomeView />}
      </CommandCatalog>
    </div>
  )
}
