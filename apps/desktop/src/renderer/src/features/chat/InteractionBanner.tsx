import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Select } from '@renderer/ui/primitives/Select'
import { ArrowRight, ChevronLeft, ChevronRight, ChevronUp, Pencil, X } from 'lucide-react'
import type {
  InteractionAnswerValue,
  InteractionRequest,
  QuestionInteractionRequest
} from '@renderer/sdk/runtime-types'
import { useSessionStore } from '@renderer/stores/session-store'
import { cn } from '@renderer/ui/cn'

interface InteractionBannerProps {
  pendingInteractions: InteractionRequest[]
  children: ReactNode
}

interface UnifiedOption {
  id: string
  label: string
  description?: string
  recommended?: boolean
  onSelect: () => void
}

interface UnifiedCard {
  id: string
  title: string
  subtitle?: string
  questionInteraction?: QuestionInteractionRequest
  options: UnifiedOption[]
  allowCustom: boolean
  inputPlaceholder: string
  submitLabel: string
  onSubmitCustom: (text: string) => void
  skipLabel: string
  onSkip: () => void
}

/**
 * Bottom-docked HITL interaction card overlaying the composer slot.
 * Currently handles `kind: 'question'` (`ask_user_question`); `kind: 'permission'` is
 * reserved in the protocol contract for future permission gating integration.
 */
export function InteractionBanner({
  pendingInteractions,
  children
}: InteractionBannerProps): React.JSX.Element {
  const [customText, setCustomText] = useState('')
  const [formValues, setFormValues] = useState<Record<string, InteractionAnswerValue>>({})
  const [pageIndex, setPageIndex] = useState(0)
  const [activeSelection, setActiveSelection] = useState<{ cardId: string; index: number } | null>(
    null
  )
  const [collapsedSignature, setCollapsedSignature] = useState<string | null>(null)
  const [answeredIds, setAnsweredIds] = useState<Record<string, true>>({})
  const inputRef = useRef<HTMLInputElement | null>(null)

  const submitting = useSessionStore((s) =>
    Boolean(s.activeSessionId && s.submittingSessionIds[s.activeSessionId])
  )
  const replyInteraction = useSessionStore((s) => s.replyInteraction)
  const cancelInteraction = useSessionStore((s) => s.cancelInteraction)

  const cards = useMemo<UnifiedCard[]>(() => {
    const out: UnifiedCard[] = []

    for (const interaction of pendingInteractions) {
      if (answeredIds[interaction.id]) continue
      if (interaction.kind !== 'question') continue

      const firstQuestion = interaction.questions[0]
      if (!firstQuestion) continue

      const isSingleQuickCard =
        interaction.questions.length === 1 && firstQuestion.type !== 'multi_select'

      const sendAnswers = (answers: Record<string, InteractionAnswerValue>): void => {
        setAnsweredIds((prev) => ({ ...prev, [interaction.id]: true }))
        void replyInteraction(interaction.id, { kind: 'question', answers })
        setCustomText('')
      }

      const sendCancel = (): void => {
        setAnsweredIds((prev) => ({ ...prev, [interaction.id]: true }))
        void cancelInteraction(interaction.id)
        setCustomText('')
      }

      if (isSingleQuickCard) {
        const opts: UnifiedOption[] =
          firstQuestion.type === 'boolean'
            ? [
                {
                  id: `${interaction.id}:true`,
                  label: '是',
                  recommended: true,
                  onSelect: () => sendAnswers({ [firstQuestion.id]: true })
                },
                {
                  id: `${interaction.id}:false`,
                  label: '否',
                  onSelect: () => sendAnswers({ [firstQuestion.id]: false })
                }
              ]
            : firstQuestion.options.map((opt, idx) => ({
                id: `${interaction.id}:opt:${idx}`,
                label: opt.label,
                description: opt.description,
                recommended: idx === 0,
                onSelect: () => sendAnswers({ [firstQuestion.id]: opt.value })
              }))

        out.push({
          id: `question:${interaction.id}`,
          title: interaction.title || firstQuestion.question,
          subtitle: interaction.title ? firstQuestion.question : firstQuestion.header,
          options: opts,
          allowCustom: firstQuestion.allow_custom || opts.length === 0,
          inputPlaceholder: opts.length > 0 ? '或输入自定义回答...' : '输入你的回复...',
          submitLabel: '提交',
          onSubmitCustom: (text) => sendAnswers({ [firstQuestion.id]: text }),
          skipLabel: '跳过',
          onSkip: sendCancel
        })
      } else {
        out.push({
          id: `question:${interaction.id}`,
          title: interaction.title || '需要你的输入',
          questionInteraction: interaction,
          options: [],
          allowCustom: false,
          inputPlaceholder: '',
          submitLabel: '提交回答',
          onSubmitCustom: () => undefined,
          skipLabel: '跳过',
          onSkip: sendCancel
        })
      }
    }

    return out
  }, [pendingInteractions, answeredIds, replyInteraction, cancelInteraction])

  const cardsSignature = cards.map((c) => c.id).join('|')
  const isCollapsed = collapsedSignature !== null && collapsedSignature === cardsSignature
  const safePageIndex = cards.length > 0 ? Math.min(pageIndex, cards.length - 1) : 0
  const current = cards[safePageIndex] ?? null

  const activeIdx =
    current && activeSelection?.cardId === current.id
      ? Math.min(activeSelection.index, Math.max(0, current.options.length - 1))
      : 0

  useEffect(() => {
    if (!current || isCollapsed || submitting) return

    const onKeyDown = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null
      const inEditable =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

      if (e.key === 'Escape') {
        e.preventDefault()
        setCollapsedSignature(cardsSignature)
        return
      }

      if (inEditable) return

      if (e.key === 'ArrowDown' && current.options.length > 0) {
        e.preventDefault()
        setActiveSelection({
          cardId: current.id,
          index: (activeIdx + 1) % current.options.length
        })
        return
      }
      if (e.key === 'ArrowUp' && current.options.length > 0) {
        e.preventDefault()
        setActiveSelection({
          cardId: current.id,
          index: (activeIdx - 1 + current.options.length) % current.options.length
        })
        return
      }
      if (e.key === 'Enter' && current.options[activeIdx]) {
        e.preventDefault()
        current.options[activeIdx].onSelect()
        return
      }
      if (e.key === 'ArrowLeft' && cards.length > 1) {
        e.preventDefault()
        setPageIndex((prev) => (prev - 1 + cards.length) % cards.length)
        return
      }
      if (e.key === 'ArrowRight' && cards.length > 1) {
        e.preventDefault()
        setPageIndex((prev) => (prev + 1) % cards.length)
        return
      }

      if (!e.metaKey && !e.ctrlKey && !e.altKey && /^[1-9]$/.test(e.key)) {
        const picked = Number.parseInt(e.key, 10) - 1
        if (current.options[picked]) {
          e.preventDefault()
          current.options[picked].onSelect()
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [current, isCollapsed, submitting, activeIdx, cards.length, cardsSignature])

  if (!current) {
    return <>{children}</>
  }

  if (isCollapsed) {
    return (
      <div className="space-y-2">
        <button
          type="button"
          onClick={() => setCollapsedSignature(null)}
          className="tewio-fade-in-soft flex w-full cursor-pointer items-center justify-between gap-3 rounded-menu border border-card bg-surface px-4 py-2 text-left text-ui text-fg shadow-xs transition-colors hover:bg-hover"
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-accent" />
            <span className="truncate font-medium">{current.title}</span>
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
        {children}
      </div>
    )
  }

  const trimmedCustom = customText.trim()

  const handleSubmitCustom = (): void => {
    if (!trimmedCustom || submitting) return
    current.onSubmitCustom(trimmedCustom)
  }

  const handleSubmitMultiQuestion = (interaction: QuestionInteractionRequest): void => {
    const answers: Record<string, InteractionAnswerValue> = {}
    for (const q of interaction.questions) {
      const val = formValues[`${interaction.id}:${q.id}`]
      if (q.type === 'boolean') {
        answers[q.id] = Boolean(val)
      } else if (q.type === 'multi_select') {
        answers[q.id] = Array.isArray(val) ? val : []
      } else if (q.type === 'single_select' && q.options.length > 0) {
        answers[q.id] = typeof val === 'string' && val ? val : q.options[0].value
      } else {
        answers[q.id] = typeof val === 'string' ? val : ''
      }
    }
    setAnsweredIds((prev) => ({ ...prev, [interaction.id]: true }))
    void replyInteraction(interaction.id, { kind: 'question', answers })
  }

  return (
    <div className="tewio-fade-in-soft rounded-composer bg-surface shadow-composer">
      <div className="flex items-start justify-between gap-3 px-5 pb-2.5 pt-4">
        <div className="min-w-0 flex-1 select-text">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-body font-medium text-fg">{current.title}</span>
          </div>
          {current.subtitle && <p className="mt-1 text-ui text-fg-secondary">{current.subtitle}</p>}
        </div>

        <div className="flex shrink-0 items-center gap-1 pt-0.5 text-fg-secondary">
          {cards.length > 1 && (
            <div className="mr-1 flex items-center gap-1 text-caption tabular-nums">
              <button
                type="button"
                aria-label="上一项"
                onClick={() => setPageIndex((prev) => (prev - 1 + cards.length) % cards.length)}
                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-chip transition-colors hover:bg-hover hover:text-fg"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-0.5">
                {safePageIndex + 1} of {cards.length}
              </span>
              <button
                type="button"
                aria-label="下一项"
                onClick={() => setPageIndex((prev) => (prev + 1) % cards.length)}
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
            onClick={() => setCollapsedSignature(cardsSignature)}
            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-chip text-fg-muted transition-colors hover:bg-hover hover:text-fg"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {current.questionInteraction ? (
        <div className="space-y-3 px-5 pb-4 pt-1">
          {current.questionInteraction.questions.map((q) => {
            const stateKey = `${current.questionInteraction!.id}:${q.id}`
            const val = formValues[stateKey]
            return (
              <div key={q.id} className="space-y-1">
                {q.header && (
                  <div className="text-caption font-medium text-fg-muted">{q.header}</div>
                )}
                <div className="text-ui font-medium text-fg select-text">{q.question}</div>
                {q.type === 'boolean' ? (
                  <label className="inline-flex items-center gap-2 text-ui text-fg-secondary">
                    <input
                      type="checkbox"
                      checked={Boolean(val)}
                      onChange={(e) =>
                        setFormValues((prev) => ({ ...prev, [stateKey]: e.target.checked }))
                      }
                    />
                    <span>启用 / 确认</span>
                  </label>
                ) : q.type === 'multi_select' && q.options.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {q.options.map((opt) => {
                      const selected = Array.isArray(val) ? val.includes(opt.value) : false
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            const prevArr = Array.isArray(val) ? val : []
                            const nextArr = selected
                              ? prevArr.filter((v) => v !== opt.value)
                              : [...prevArr, opt.value]
                            setFormValues((prev) => ({ ...prev, [stateKey]: nextArr }))
                          }}
                          className={cn(
                            'rounded-control border px-2.5 py-1 text-ui transition-colors',
                            selected
                              ? 'border-accent bg-active text-fg'
                              : 'border-card bg-surface text-fg-secondary'
                          )}
                        >
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                ) : q.options.length > 0 ? (
                  <Select
                    aria-label={q.id}
                    value={typeof val === 'string' ? val : (q.options[0]?.value ?? '')}
                    options={q.options.map((opt) => ({ value: opt.value, label: opt.label }))}
                    onChange={(next) => setFormValues((prev) => ({ ...prev, [stateKey]: next }))}
                  />
                ) : (
                  <input
                    type="text"
                    value={typeof val === 'string' ? val : ''}
                    onChange={(e) =>
                      setFormValues((prev) => ({ ...prev, [stateKey]: e.target.value }))
                    }
                    className="w-full rounded-control border border-card bg-surface px-2.5 py-1.5 text-ui focus:outline-none"
                  />
                )}
              </div>
            )
          })}
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={current.onSkip}
              className="cursor-pointer rounded-full border border-card bg-surface px-3.5 py-1 text-ui text-fg hover:bg-hover disabled:opacity-50"
            >
              {current.skipLabel}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleSubmitMultiQuestion(current.questionInteraction!)}
              className="cursor-pointer rounded-full bg-accent px-4 py-1 text-ui text-accent-fg hover:opacity-90 disabled:opacity-50"
            >
              {current.submitLabel}
            </button>
          </div>
        </div>
      ) : (
        <>
          {current.options.length > 0 && (
            <div className="concentric-inset-3 space-y-0.5 px-3 pb-1">
              {current.options.map((opt, idx) => {
                const isActive = idx === activeIdx
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={submitting}
                    onMouseEnter={() => setActiveSelection({ cardId: current.id, index: idx })}
                    onClick={opt.onSelect}
                    className={cn(
                      'flex w-full cursor-pointer items-center justify-between gap-3 rounded-nested px-3 py-2.5 text-left transition-colors disabled:cursor-default disabled:opacity-50',
                      isActive ? 'bg-subtle' : 'bg-transparent hover:bg-subtle/60'
                    )}
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={cn(
                          'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-chip text-caption font-medium tabular-nums transition-colors',
                          isActive ? 'bg-accent text-accent-fg' : 'bg-subtle text-fg-secondary'
                        )}
                      >
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-ui font-medium text-fg">{opt.label}</span>
                          {opt.recommended && (
                            <span className="rounded-chip bg-active px-1.5 py-0.5 text-caption font-normal text-fg-secondary">
                              推荐
                            </span>
                          )}
                        </div>
                        {opt.description && (
                          <div className="mt-0.5 text-ui font-normal leading-snug text-fg-secondary">
                            {opt.description}
                          </div>
                        )}
                      </div>
                    </div>

                    {isActive && (
                      <ArrowRight
                        className="h-4 w-4 shrink-0 text-fg-secondary"
                        strokeWidth={1.75}
                      />
                    )}
                  </button>
                )
              })}
            </div>
          )}

          {current.allowCustom ? (
            <div className="mx-3 mt-1 flex items-center gap-2.5 border-t border-hairline px-2 py-2.5">
              <Pencil className="h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.65} />
              <input
                ref={inputRef}
                type="text"
                value={customText}
                disabled={submitting}
                onChange={(e) => setCustomText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleSubmitCustom()
                  }
                }}
                placeholder={current.inputPlaceholder}
                className="min-w-0 flex-1 bg-transparent text-ui font-normal text-fg placeholder:text-fg-muted focus:outline-none disabled:opacity-50"
              />
              {trimmedCustom ? (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitCustom}
                  className="shrink-0 cursor-pointer rounded-full bg-accent px-3.5 py-1 text-ui font-normal text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {current.submitLabel}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={current.onSkip}
                  className="shrink-0 cursor-pointer rounded-full border border-card bg-surface px-3.5 py-1 text-ui font-normal text-fg transition-colors hover:bg-hover disabled:opacity-50"
                >
                  {current.skipLabel}
                </button>
              )}
            </div>
          ) : (
            <div className="mx-3 mt-1 flex justify-end border-t border-hairline px-2 py-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={current.onSkip}
                className="shrink-0 cursor-pointer rounded-full border border-card bg-surface px-3.5 py-1 text-ui font-normal text-fg transition-colors hover:bg-hover disabled:opacity-50"
              >
                {current.skipLabel}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
