import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FileText, Minimize2, Puzzle, Sparkles } from 'lucide-react'
import type { CommandInfo } from '@renderer/sdk/runtime-types'
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { useWorkbenchStore } from '@renderer/stores/workbench-store'
import { menuItemClass } from '@renderer/ui/menu-styles'
import { Popover, PopoverAnchor, PopoverContent } from '@renderer/ui/primitives/Popover'
import { applySlashCommand, extractSlashQuery, filterSlashCommands } from './slash-commands'

const icons = { builtin: Minimize2, extension: Puzzle, prompt: FileText, skill: Sparkles }

interface ComposerInputProps {
  disabled: boolean
  readOnly: boolean
  placeholder: string
  onSend: (mode: 'normal' | 'steer') => void
}

/** 编辑会话草稿并提供 Slash 命令补全。选择命令时只替换命令名，保留参数和输入焦点。 */
export function ComposerInput({
  disabled,
  readOnly,
  placeholder,
  onSend
}: ComposerInputProps): React.JSX.Element {
  const input = useRef<HTMLTextAreaElement>(null)
  const pendingCaret = useRef<number | null>(null)
  const listId = useId()
  const client = useRuntimeStore((s) => s.client)
  const selected = useWorkbenchStore((s) => s.selectedWorkspaceDir)
  const workspace = useSessionStore((s) => s.activeWorkspaceDir) ?? selected
  const running = useSessionStore((s) => (s.isStreaming ? s.activeSessionId : null))
  const text = useSessionStore((s) => s.drafts[s.activeSessionId ?? '']?.text ?? '')
  const setDraft = useSessionStore((s) => s.setDraft)
  const addAttachments = useSessionStore((s) => s.addAttachments)
  const [caret, setCaret] = useState(0)
  const [highlight, setHighlight] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const match = disabled || readOnly || dismissed ? null : extractSlashQuery(text, caret)
  const enabled = !!match
  const request = useMemo(
    () => (enabled && client ? { client, workspace, running } : null),
    [enabled, client, workspace, running]
  )
  const [catalog, setCatalog] = useState<{
    request: typeof request
    commands: CommandInfo[]
    error?: string
  }>()

  // 输入前缀时复用本次查询结果，重新打开菜单时再查询，以反映 Plugin 启停变化。
  useEffect(() => {
    if (!request) return
    let current = true
    request.client.listCommands(request.workspace, request.running).then(
      (commands) => {
        if (current) setCatalog({ request, commands })
      },
      (error) => {
        if (current) setCatalog({ request, commands: [], error: String(error) })
      }
    )
    return () => {
      current = false
    }
  }, [request])

  const result = catalog?.request === request ? catalog : undefined
  const query = match?.query
  const menu = useMemo(() => {
    if (!result || query === undefined) return null
    const commands = filterSlashCommands(result.commands, query)
    if (!commands.length && !result.error) return null
    return { commands, index: Math.min(highlight, commands.length - 1), error: result.error }
  }, [query, result, highlight])

  // Radix 在退出动画结束后才卸载浮层。保留最后一帧的列表和选中项，避免收起时高度跳变。
  const [lastMenu, setLastMenu] = useState(menu)
  if (menu && menu !== lastMenu) setLastMenu(menu)
  const visible = menu ?? lastMenu
  const active = menu?.commands[menu.index]
  const optionId = menu && active ? `${listId}-${menu.index}` : undefined

  useLayoutEffect(() => {
    const el = input.current!
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
    // 在 React 写入受控值之后恢复光标，否则 Chromium 会将光标移至已有参数末尾。
    if (pendingCaret.current !== null) {
      el.focus()
      el.setSelectionRange(pendingCaret.current, pendingCaret.current)
      pendingCaret.current = null
    }
  }, [text, dismissed])

  useEffect(() => {
    if (optionId) document.getElementById(optionId)?.scrollIntoView({ block: 'nearest' })
  }, [optionId])

  function select(command: CommandInfo): void {
    if (!match) return
    const next = applySlashCommand(text, command.name, match.replaceEnd)
    pendingCaret.current = next.caret
    setDraft({ text: next.text })
    setCaret(next.caret)
    setDismissed(true)
  }

  function handlePaste(event: React.ClipboardEvent<HTMLTextAreaElement>): void {
    const clipboard = event.clipboardData
    const files = Array.from(clipboard.files)
    if (!files.length) return
    // 表格等富文本可能同时提供位图。Finder 则会在复制文件时附带纯文本文件名。
    if (
      clipboard.getData('text/plain').trim() &&
      !files.some((file) => window.tewioDesktop.getPathForFile(file))
    )
      return
    event.preventDefault()
    void addAttachments(files)
    setDismissed(true)
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.nativeEvent.isComposing) return
    const { key, shiftKey, metaKey, ctrlKey } = event
    if (menu && key === 'Escape') {
      event.preventDefault()
      setDismissed(true)
      return
    }
    if (menu && active && !shiftKey && !metaKey && !ctrlKey) {
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        event.preventDefault()
        const step = key === 'ArrowDown' ? 1 : -1
        setHighlight((menu.index + step + menu.commands.length) % menu.commands.length)
        return
      }
      if (key === 'Tab' || (key === 'Enter' && active.name !== text.slice(1, match?.replaceEnd))) {
        event.preventDefault()
        select(active)
        return
      }
    }
    if (key === 'Enter' && (!shiftKey || metaKey || ctrlKey)) {
      event.preventDefault()
      setDismissed(true)
      onSend(metaKey || ctrlKey ? 'steer' : 'normal')
    }
  }

  return (
    <Popover open={!!menu} onOpenChange={(value) => setDismissed(!value)}>
      <PopoverAnchor asChild>
        <div className="px-4 pb-1.5 pt-3.5">
          <textarea
            ref={input}
            data-chat-input
            rows={1}
            value={text}
            aria-autocomplete="list"
            aria-controls={active ? listId : undefined}
            aria-activedescendant={optionId}
            onChange={(event) => {
              setDraft({ text: event.currentTarget.value })
              setCaret(event.currentTarget.selectionStart)
              setHighlight(0)
              setDismissed(false)
            }}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
            onPaste={handlePaste}
            onKeyDown={handleKeyDown}
            disabled={disabled}
            readOnly={readOnly}
            placeholder={placeholder}
            className="max-h-[180px] min-h-[42px] w-full resize-none bg-transparent text-body text-fg [-webkit-font-smoothing:auto] placeholder:text-fg-muted focus:outline-none disabled:opacity-60"
          />
        </div>
      </PopoverAnchor>
      {visible && (
        <PopoverContent
          side="top"
          align="start"
          sideOffset={8}
          inert={!menu}
          className="w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-card shadow-floating ring-1 ring-hairline"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (event.target === input.current) event.preventDefault()
          }}
        >
          {visible.error ? (
            <div role="alert" className="px-3 py-2 text-ui text-danger">
              命令加载失败，{visible.error}
            </div>
          ) : (
            <div
              id={listId}
              role="listbox"
              aria-label="可用命令"
              className="max-h-[min(264px,var(--radix-popover-content-available-height))] space-y-0.5 overflow-y-auto"
            >
              {visible.commands.map((command, i) => {
                const Icon = icons[command.source]
                return (
                  <button
                    key={command.name}
                    id={`${listId}-${i}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={visible.index === i}
                    data-highlighted={visible.index === i ? '' : undefined}
                    onMouseMove={() => setHighlight(i)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => select(command)}
                    className={menuItemClass(
                      false,
                      'min-h-9 w-full justify-start gap-2.5 text-left'
                    )}
                  >
                    <Icon className="size-4 shrink-0 text-menu-icon" strokeWidth={1.65} />
                    <span className="max-w-2/3 truncate font-mono text-code font-medium text-accent">
                      /{command.name}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-ui text-fg-muted">
                      {command.description}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </PopoverContent>
      )}
    </Popover>
  )
}
