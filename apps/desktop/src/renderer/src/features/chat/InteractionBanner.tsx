import { useEffect, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ChevronUp, X } from 'lucide-react'
import type {
  InteractionAnswerValue,
  InteractionRequest,
  QuestionInteractionRequest
} from '@renderer/sdk/runtime-types'
import { useChatStore } from './chat-store'
import { QuickQuestion } from './QuickQuestion'
import { QuestionForm } from './QuestionForm'

interface InteractionBannerProps {
  pendingInteractions: InteractionRequest[]
  children: ReactNode
}

/** 待处理列表只取自会话，翻页和收起时保留各自的表单。 */
export function InteractionBanner({
  pendingInteractions,
  children
}: InteractionBannerProps): React.JSX.Element {
  const cards = pendingInteractions.filter(
    (i): i is QuestionInteractionRequest => i.kind === 'question' && i.questions.length > 0
  )
  const [pageIndex, setPageIndex] = useState(0)
  const [collapsedSignature, setCollapsedSignature] = useState<string | null>(null)
  const cardsSignature = cards.map((c) => c.id).join('|')
  const isCollapsed = collapsedSignature === cardsSignature
  const safePageIndex = Math.min(pageIndex, cards.length - 1)
  const current = cards[safePageIndex]
  if (!current) return <>{children}</>
  const collapse = (): void => setCollapsedSignature(cardsSignature)
  const page = (delta: number): void =>
    setPageIndex((safePageIndex + delta + cards.length) % cards.length)
  return (
    <>
      {isCollapsed && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setCollapsedSignature(null)}
            className="tewio-fade-in-soft flex w-full cursor-pointer items-center justify-between gap-3 rounded-menu border border-card bg-surface px-4 py-2 text-left text-ui text-fg shadow-xs transition-colors hover:bg-hover"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-full bg-accent" />
              <span className="truncate font-medium">
                {current.title || current.questions[0]?.question}
              </span>
              {cards.length > 1 && (
                <span className="shrink-0 text-caption text-fg-muted">
                  共 {cards.length} 项待处理
                </span>
              )}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-caption text-fg-secondary">
              <span>展开处理</span>
              <ChevronUp className="h-3.5 w-3.5" />
            </span>
          </button>
        </div>
      )}
      {isCollapsed && children}
      {cards.map((card, i) => (
        <QuestionCard
          key={card.id}
          interaction={card}
          active={!isCollapsed && i === safePageIndex}
          collapse={collapse}
          page={page}
          count={cards.length}
          index={i}
        />
      ))}
    </>
  )
}

function QuestionCard({
  interaction,
  active,
  collapse,
  page,
  count,
  index
}: {
  interaction: QuestionInteractionRequest
  active: boolean
  collapse: () => void
  page: (delta: number) => void
  count: number
  index: number
}): React.JSX.Element | null {
  const [activeIdx, setActiveSelection] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const side = useChatStore((s) => !!s.afterMessageId)
  const reply = useChatStore((s) => s.replyInteraction)
  const cancel = useChatStore((s) => s.cancelInteraction)
  const first = interaction.questions[0]
  const quick = interaction.questions.length === 1 && first?.type !== 'multi_select'
  const options =
    first?.type === 'boolean'
      ? [
          { label: '是', value: 'true' },
          { label: '否', value: 'false' }
        ]
      : (first?.options ?? [])
  const send = async (answers?: Record<string, InteractionAnswerValue>): Promise<void> => {
    if (submitting) return
    setSubmitting(true)
    try {
      if (answers) await reply(interaction.id, { kind: 'question', answers })
      else await cancel(interaction.id)
    } finally {
      setSubmitting(false)
    }
  }
  const skip = (): void => {
    void send()
  }
  const choose = (i: number): void => {
    const option = options[i]
    if (first && option)
      void send({ [first.id]: first.type === 'boolean' ? option.value === 'true' : option.value })
  }
  useEffect(() => {
    if (!active || submitting) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.metaKey ||
        event.altKey ||
        event.ctrlKey
      )
        return
      const target = event.target
      // 两个视图可能同时等待用户输入。只让焦点所属的对话处理快捷键。
      const inSideChat =
        target instanceof HTMLElement && !!target.closest('[data-chat-view="side"]')
      if (side !== inSideChat) return
      if (
        target instanceof HTMLElement &&
        target.closest('[role="dialog"],[role="alertdialog"],[role="listbox"],[role="menu"]')
      )
        return
      const key = event.key
      if (key === 'Escape') collapse()
      else if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.closest('input,textarea,button'))
      )
        return
      else if (count > 1 && (key === 'ArrowLeft' || key === 'ArrowRight'))
        page(key === 'ArrowLeft' ? -1 : 1)
      else if (!quick || !options.length) return
      else if (key === 'ArrowDown' || key === 'ArrowUp')
        setActiveSelection(
          (activeIdx + (key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
        )
      else if (key === 'Enter') choose(activeIdx)
      else if (/^[1-9]$/.test(key) && options[Number(key) - 1]) choose(Number(key) - 1)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })
  if (!first) return null
  const title = interaction.title || (quick ? first.question : '需要你的输入')
  const subtitle = quick ? (interaction.title ? first.question : first.header) : undefined
  return (
    <fieldset
      disabled={submitting}
      hidden={!active}
      className="tewio-fade-in-soft min-w-0 rounded-composer bg-surface shadow-composer"
    >
      <div className="flex items-start justify-between gap-3 px-5 pb-2.5 pt-4">
        <div className="min-w-0 flex-1 select-text">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-body font-medium text-fg">{title}</span>
          </div>
          {subtitle && <p className="mt-1 text-ui text-fg-secondary">{subtitle}</p>}
        </div>

        <div className="flex shrink-0 items-center gap-1 pt-0.5 text-fg-secondary">
          {count > 1 && (
            <div className="mr-1 flex items-center gap-1 text-caption tabular-nums">
              <button
                type="button"
                aria-label="上一项"
                onClick={() => page(-1)}
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-chip transition-colors hover:bg-hover hover:text-fg"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-0.5">
                {index + 1} of {count}
              </span>
              <button
                type="button"
                aria-label="下一项"
                onClick={() => page(1)}
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-chip transition-colors hover:bg-hover hover:text-fg"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          <button
            type="button"
            title="收起并切换回输入框 (Esc)"
            aria-label="收起"
            onClick={collapse}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-chip text-fg-muted transition-colors hover:bg-hover hover:text-fg"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {quick ? (
        <QuickQuestion
          question={{ ...first, options }}
          activeIdx={activeIdx}
          setActiveSelection={setActiveSelection}
          choose={choose}
          skip={skip}
          submit={(text) => void send({ [first.id]: text })}
        />
      ) : (
        <QuestionForm
          interaction={interaction}
          submit={(answers) => void send(answers)}
          skip={skip}
        />
      )}
    </fieldset>
  )
}
