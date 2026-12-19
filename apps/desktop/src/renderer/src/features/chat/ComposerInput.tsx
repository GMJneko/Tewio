import {
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { matchSlashCommand } from '@tewio/protocol'
import type { CommandInfo } from '@renderer/sdk/runtime-types'
import { useSessionStore } from '@renderer/stores/session-store'
import { InlineNotice } from '@renderer/ui/InlineNotice'
import { menuItemClass } from '@renderer/ui/menu-styles'
import { Popover, PopoverAnchor, PopoverContent } from '@renderer/ui/primitives/Popover'
import { CommandCatalog } from './command-catalog'
import { CommandIcon, CommandMark } from './CommandMark'
import { applySlashCommand, extractSlashQuery, filterSlashCommands } from './slash-commands'

interface ComposerInputProps {
  ref: React.Ref<HTMLTextAreaElement>
  disabled: boolean
  readOnly: boolean
  placeholder: string
  onSend: (mode: 'normal' | 'steer') => void
}

/** 编辑会话草稿并提供 Slash 命令补全。选择命令时只替换命令名，保留参数和输入焦点。 */
export function ComposerInput({
  ref,
  disabled,
  readOnly,
  placeholder,
  onSend
}: ComposerInputProps): React.JSX.Element {
  const input = useRef<HTMLTextAreaElement>(null)
  const mark = useRef<HTMLSpanElement>(null)
  const raw = useRef<HTMLSpanElement>(null)
  useImperativeHandle(ref, () => input.current!, [])
  const pendingCaret = useRef<number | null>(null)
  const listId = useId()
  const result = useContext(CommandCatalog)
  const inSession = useSessionStore((s) => s.activeSessionId !== null)
  const text = useSessionStore((s) => s.drafts[s.activeSessionId ?? '']?.text ?? '')
  const setDraft = useSessionStore((s) => s.setDraft)
  const [caret, setCaret] = useState<number | null>(null)
  const [highlight, setHighlight] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const match =
    disabled || readOnly || dismissed || caret === null ? null : extractSlashQuery(text, caret)
  const command = result && matchSlashCommand(text, result.commands)
  const marked = command && caret !== null && caret <= command.name.length ? undefined : command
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
    // 原生 textarea 保留完整调用以支持选择、复制和撤销。只调整首行宽度，光标进入命令时恢复原文。
    if (mark.current && raw.current) {
      const label = mark.current.scrollWidth
      const token = raw.current.getBoundingClientRect().width
      el.style.textIndent = `calc(min(${label}px, 100% - 2em) - ${token}px)`
    } else {
      el.style.textIndent = ''
    }
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
    // 在 React 写入受控值之后恢复光标，否则 Chromium 会将光标移至已有参数末尾。
    if (pendingCaret.current !== null) {
      el.focus()
      el.setSelectionRange(pendingCaret.current, pendingCaret.current)
      pendingCaret.current = null
    }
    if (mark.current) mark.current.style.top = `${-el.scrollTop}px`
  }, [text, dismissed, marked])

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
        <div className="px-4 pt-2 pb-1.5 first:pt-3.5">
          <div className="relative overflow-hidden text-body [-webkit-font-smoothing:auto]">
            {marked && (
              <>
                <span ref={raw} aria-hidden className="invisible absolute whitespace-pre">
                  /{marked.name}
                </span>
                <span
                  ref={mark}
                  aria-hidden
                  className="pointer-events-none absolute left-0 max-w-[calc(100%-2em)] truncate bg-surface pr-0.5"
                >
                  <CommandMark {...marked} />
                </span>
              </>
            )}
            <textarea
              ref={input}
              data-chat-input
              autoFocus={inSession}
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
              onFocus={(event) => setCaret(event.currentTarget.selectionStart)}
              onBlur={() => setCaret(null)}
              onScroll={(event) => {
                if (mark.current) mark.current.style.top = `${-event.currentTarget.scrollTop}px`
              }}
              onPaste={(event) => {
                if (event.clipboardData.types.includes('Files')) setDismissed(true)
              }}
              onKeyDown={handleKeyDown}
              disabled={disabled}
              readOnly={readOnly}
              placeholder={placeholder}
              className="block max-h-[180px] min-h-[42px] w-full resize-none bg-transparent text-fg placeholder:text-fg-muted focus:outline-none disabled:opacity-60"
            />
          </div>
        </div>
      </PopoverAnchor>
      {visible && (
        <PopoverContent
          side="top"
          align="start"
          sideOffset={8}
          inert={!menu}
          className="w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-card"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => {
            if (event.target === input.current) event.preventDefault()
          }}
        >
          {visible.error ? (
            <InlineNotice message={`命令加载失败，${visible.error}`} />
          ) : (
            <div
              id={listId}
              role="listbox"
              aria-label="可用命令"
              className="max-h-[min(264px,var(--radix-popover-content-available-height))] space-y-0.5 overflow-y-auto"
            >
              {visible.commands.map((command, i) => {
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
                    <CommandIcon
                      source={command.source}
                      className="size-4 shrink-0 text-menu-icon"
                    />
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
