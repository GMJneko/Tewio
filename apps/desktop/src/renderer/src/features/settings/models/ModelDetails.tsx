import { Image } from 'lucide-react'
import type { CustomProviderModel } from '@renderer/sdk/runtime-types'
import { cn } from '@renderer/ui/cn'
import { formatContextLimit, formatExtraInputModalitiesSummary } from './model-forms'

export function ModelInputBadge({ model }: { model: CustomProviderModel }): React.JSX.Element {
  const extraModalities = formatExtraInputModalitiesSummary(model.input_modalities)
  return (
    <span
      title={extraModalities ? `支持的输入模态：文本 / ${extraModalities}` : undefined}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-caption ring-1 ring-hairline',
        extraModalities ? 'text-fg-secondary' : 'text-fg-muted'
      )}
    >
      {extraModalities && <Image className="h-3 w-3" strokeWidth={1.7} />}
      {extraModalities || '纯文本'}
    </span>
  )
}

export function CustomModelMetaLine({ model }: { model: CustomProviderModel }): React.JSX.Element {
  const ctxLabel = formatContextLimit(model.context_limit)
  const outLabel = formatContextLimit(model.output_limit)
  return (
    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-caption text-fg-secondary">
      <span className="truncate">{model.id}</span>
      {ctxLabel && (
        <>
          <span className="text-fg-muted">·</span>
          <span>上下文 {ctxLabel}</span>
        </>
      )}
      {outLabel && (
        <>
          <span className="text-fg-muted">·</span>
          <span>输出 {outLabel}</span>
        </>
      )}
    </div>
  )
}
