import { useRef, useState, type ReactElement } from 'react'
import { AlertDialog } from 'radix-ui'
import { GitBranch, Pencil, Trash2 } from 'lucide-react'
import type { SessionSummary } from '@renderer/sdk/runtime-types'
import { deleteWithTabs } from '@renderer/stores/sidebar-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { InlineNotice } from '@renderer/ui/InlineNotice'
import { toast } from '@renderer/ui/toast'
import { preventPointerCloseAutoFocus } from '@renderer/ui/focus'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@renderer/ui/Menu'

/** 项目和最近任务共用的行操作。右键只定位目标，不改变当前打开的会话。 */
export function SessionActions({
  session,
  children
}: {
  session: SessionSummary
  children: ReactElement
}): React.JSX.Element {
  const { session_id: id, status, title } = session
  const busy = status === 'running' || status === 'waiting_interaction'
  const submitting = useSessionStore(
    (s) => !!s.submittingSessionIds[id] || (s.activeSessionId === id && s.isStreaming)
  )
  const [draft, setDraft] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const cancelled = useRef(false)
  const movingFocus = useRef(false)

  const save = async (): Promise<void> => {
    if (cancelled.current || saving || draft === null) return
    const next = draft.trim()
    if (!next) {
      setError('会话名称不能为空')
      return
    }
    setSaving(true)
    try {
      if (next !== title || session.title_pending) {
        await useSessionStore.getState().renameSession(id, next)
      }
      setDraft(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const remove = async (): Promise<void> => {
    setSaving(true)
    try {
      await deleteWithTabs(id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  if (draft !== null) {
    return (
      <div>
        <input
          aria-label="会话名称"
          autoFocus
          readOnly={saving}
          maxLength={80}
          value={draft}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            setDraft(event.target.value)
            setError('')
          }}
          onBlur={() => void save()}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.nativeEvent.isComposing || saving) return
            // Enter 与点击外部共用失焦保存；取消时先拦截卸载可能引发的 blur。
            if (event.key === 'Enter') event.currentTarget.blur()
            if (event.key === 'Escape') {
              cancelled.current = true
              setDraft(null)
            }
          }}
          className="block w-full rounded-control bg-surface px-2 py-1.5 text-ui font-medium text-fg ring-1 ring-inset ring-accent/40 focus:outline-none"
        />
        <InlineNotice message={error} className="mt-1" />
      </div>
    )
  }

  return (
    <>
      <ContextMenu modal={false}>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent
          className="min-w-[168px]"
          onCloseAutoFocus={(event) => {
            if (movingFocus.current) {
              movingFocus.current = false
              event.preventDefault()
            }
          }}
        >
          <ContextMenuItem
            icon={<Pencil className="h-4 w-4" strokeWidth={1.65} />}
            label="重命名"
            onSelect={() => {
              movingFocus.current = true
              cancelled.current = false
              setError('')
              setDraft(title)
            }}
          />
          <ContextMenuItem
            icon={<GitBranch className="h-4 w-4" strokeWidth={1.65} />}
            disabled={busy || submitting}
            label="创建分支"
            onSelect={() => {
              movingFocus.current = true
              void useSessionStore.getState().forkSession(id).catch(toast.error)
            }}
          />
          <ContextMenuSeparator />
          <ContextMenuItem
            danger
            disabled={busy}
            icon={<Trash2 className="h-4 w-4" strokeWidth={1.65} />}
            label="删除会话"
            onSelect={() => {
              setError('')
              setConfirming(true)
            }}
          />
        </ContextMenuContent>
      </ContextMenu>
      <AlertDialog.Root open={confirming} onOpenChange={setConfirming}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="tewio-overlay" />
          <AlertDialog.Content
            onCloseAutoFocus={preventPointerCloseAutoFocus}
            className="tewio-dialog h-fit w-[400px] bg-surface p-5"
          >
            <AlertDialog.Title className="text-heading font-semibold text-fg">
              删除会话？
            </AlertDialog.Title>
            <AlertDialog.Description className="mt-2 break-words text-ui text-fg-secondary">
              会话“{title}”及其所有消息将被永久删除，无法恢复。
            </AlertDialog.Description>
            <InlineNotice message={error} className="mt-2" />
            <div className="mt-5 flex justify-end gap-2 text-ui">
              <AlertDialog.Cancel
                disabled={saving}
                className="cursor-pointer rounded-control px-3 py-1.5 text-fg transition-colors hover:bg-hover disabled:opacity-50"
              >
                取消
              </AlertDialog.Cancel>
              <button
                type="button"
                disabled={busy || saving}
                onClick={() => void remove()}
                className="cursor-pointer rounded-control bg-danger px-3 py-1.5 font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {saving ? '删除中…' : '删除会话'}
              </button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </>
  )
}
