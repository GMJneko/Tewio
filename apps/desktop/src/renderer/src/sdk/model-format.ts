import type { ThinkingLevel } from './runtime-types'
export const THINKING_LEVEL_OPTIONS: Array<{
  value: ThinkingLevel
  label: string
  shortLabel: string
}> = [
  { value: 'off', label: '关闭', shortLabel: '关闭' },
  { value: 'minimal', label: '极低', shortLabel: '极低' },
  { value: 'low', label: '低', shortLabel: '低' },
  { value: 'medium', label: '中', shortLabel: '中' },
  { value: 'high', label: '高', shortLabel: '高' },
  { value: 'xhigh', label: '极高', shortLabel: '极高' },
  { value: 'max', label: '最大', shortLabel: 'Max' }
]

const VARIANT_LABEL_MAP = Object.fromEntries(
  THINKING_LEVEL_OPTIONS.map((option) => [option.value, option.shortLabel])
)

/** 将推理等级 ID 格式化为中文易读标签（未知等级原样保留）。 */
export function formatVariantLabel(variantId: string): string {
  return VARIANT_LABEL_MAP[variantId] ?? variantId
}
