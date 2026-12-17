import { useState } from 'react'
import { Paperclip } from 'lucide-react'
import { useSessionStore } from '@renderer/stores/session-store'
import { ConversationView } from './ConversationView'
import { EmptyWelcomeView } from './EmptyWelcomeView'

export function ChatPage(): React.JSX.Element {
  const activeSessionId = useSessionStore((s) => s.activeSessionId)
  const addAttachments = useSessionStore((s) => s.addAttachments)
  const [dragging, setDragging] = useState(false)

  // 交互卡片可能临时替换输入框。仅当当前页面可编辑时接受文件。
  function handleDrag(event: React.DragEvent<HTMLDivElement>): void {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    const input = event.currentTarget.querySelector<HTMLTextAreaElement>(
      '[data-chat-input]:enabled'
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
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      onDragOver={handleDrag}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={handleDrag}
    >
      {activeSessionId ? <ConversationView /> : <EmptyWelcomeView />}
      {dragging && (
        <div className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-3 rounded-dialog border-2 border-dashed border-focus-ring bg-surface/90 text-body font-medium text-fg backdrop-blur-sm">
          <Paperclip className="size-6" />
          松开以添加文件或图片
        </div>
      )}
    </div>
  )
}
