import { useState } from 'react'
import type {
  InteractionAnswerValue,
  QuestionInteractionRequest
} from '@renderer/sdk/runtime-types'
import { Select } from '@renderer/ui/primitives/Select'
import { cn } from '@renderer/ui/cn'

/** 表单草稿与当前问题同寿命，提交失败时允许在原处修改。 */
export function QuestionForm({
  interaction,
  submit,
  skip
}: {
  interaction: QuestionInteractionRequest
  submit: (answers: Record<string, InteractionAnswerValue>) => void
  skip: () => void
}): React.JSX.Element {
  const [formValues, setFormValues] = useState<Record<string, InteractionAnswerValue>>({})
  const handleSubmitMultiQuestion = (): void => {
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
    submit(answers)
  }

  return (
    <div className="space-y-3 px-5 pb-4 pt-1">
      {interaction.questions.map((q) => {
        const stateKey = `${interaction.id}:${q.id}`
        const val = formValues[stateKey]
        return (
          <div key={q.id} className="space-y-1">
            {q.header && <div className="text-caption font-medium text-fg-muted">{q.header}</div>}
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
                onChange={(e) => setFormValues((prev) => ({ ...prev, [stateKey]: e.target.value }))}
                className="w-full rounded-control border border-card bg-surface px-2.5 py-1.5 text-ui focus:outline-none"
              />
            )}
          </div>
        )
      })}
      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"

          onClick={skip}
          className="cursor-pointer rounded-full border border-card bg-surface px-3.5 py-1 text-ui text-fg hover:bg-hover disabled:opacity-50"
        >
          跳过
        </button>
        <button
          type="button"

          onClick={handleSubmitMultiQuestion}
          className="cursor-pointer rounded-full bg-accent px-4 py-1 text-ui text-accent-fg hover:opacity-90 disabled:opacity-50"
        >
          提交回答
        </button>
      </div>
    </div>
  )
}
