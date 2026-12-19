import { useState } from 'react'
import { ArrowRight, Pencil } from 'lucide-react'
import type { AskUserQuestionItem } from '@renderer/sdk/runtime-types'
import { cn } from '@renderer/ui/cn'

/** 单题快捷选项和自定义回答，保留本题的输入。 */
export function QuickQuestion({
  question,
  activeIdx,
  setActiveSelection,
  choose,
  skip,
  submit
}: {
  question: AskUserQuestionItem
  activeIdx: number
  setActiveSelection: (index: number) => void
  choose: (index: number) => void
  skip: () => void
  submit: (value: string) => void
}): React.JSX.Element {
  const [customText, setCustomText] = useState('')
  const options = question.options
  const allowCustom = question.allow_custom || !options.length
  const inputPlaceholder = options.length ? '或输入自定义回答...' : '输入你的回复...'
  const trimmedCustom = customText.trim()
  const handleSubmitCustom = (): void => {
    if (trimmedCustom) submit(trimmedCustom)
  }
  return (
    <>
      {options.length > 0 && (
        <div className="concentric-inset-3 space-y-0.5 px-3 pb-1">
          {options.map((opt, idx) => {
            const isActive = idx === activeIdx
            return (
              <button
                key={opt.value}
                type="button"

                onMouseEnter={() => setActiveSelection(idx)}
                onClick={() => choose(idx)}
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
                      {idx === 0 && (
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
                  <ArrowRight className="h-4 w-4 shrink-0 text-fg-secondary" strokeWidth={1.75} />
                )}
              </button>
            )
          })}
        </div>
      )}

      {allowCustom ? (
        <div className="mx-3 mt-1 flex items-center gap-2.5 border-t border-hairline px-2 py-2.5">
          <Pencil className="h-4 w-4 shrink-0 text-fg-muted" strokeWidth={1.65} />
          <input
            type="text"
            value={customText}

            onChange={(e) => setCustomText(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') {
                e.preventDefault()
                handleSubmitCustom()
              }
            }}
            placeholder={inputPlaceholder}
            className="min-w-0 flex-1 bg-transparent text-ui font-normal text-fg placeholder:text-fg-muted focus:outline-none disabled:opacity-50"
          />
          {trimmedCustom ? (
            <button
              type="button"

              onClick={handleSubmitCustom}
              className="shrink-0 cursor-pointer rounded-full bg-accent px-3.5 py-1 text-ui font-normal text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              提交
            </button>
          ) : (
            <button
              type="button"

              onClick={skip}
              className="shrink-0 cursor-pointer rounded-full border border-card bg-surface px-3.5 py-1 text-ui font-normal text-fg transition-colors hover:bg-hover disabled:opacity-50"
            >
              跳过
            </button>
          )}
        </div>
      ) : (
        <div className="mx-3 mt-1 flex justify-end border-t border-hairline px-2 py-2.5">
          <button
            type="button"

            onClick={skip}
            className="shrink-0 cursor-pointer rounded-full border border-card bg-surface px-3.5 py-1 text-ui font-normal text-fg transition-colors hover:bg-hover disabled:opacity-50"
          >
            跳过
          </button>
        </div>
      )}
    </>
  )
}
