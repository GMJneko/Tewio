import type { ModelRef, ProviderInfo, ProviderModelInfo } from './runtime-types'

export interface ResolvedModelEntry {
  provider: ProviderInfo
  model: ProviderModelInfo
  ref: ModelRef
}

export interface ProviderModelGroup {
  provider: ProviderInfo
  models: ProviderModelInfo[]
}

/**
 * 解析当前生效的模型：优先显式选中模型 > 全局默认模型 > 首个已连接供应商的首个可用模型。
 * 保证界面展示名称与实际发往 Runtime 的默认模型保持一致，不再退化为模糊的“默认模型”文案。
 */
export function resolveActiveModel(
  providers: readonly ProviderInfo[],
  selectedModel: ModelRef | null,
  defaultModel: ModelRef | null | undefined
): ResolvedModelEntry | null {
  const available = providers.filter((p) => p.connected && p.models.length > 0)

  const lookup = (ref: ModelRef | null | undefined): ResolvedModelEntry | null => {
    if (!ref) return null
    const provider = available.find((p) => p.id === ref.provider_id)
    const model = provider?.models.find((m) => m.id === ref.model_id)
    if (!provider || !model) return null
    return { provider, model, ref: { provider_id: provider.id, model_id: model.id } }
  }

  const explicit = lookup(selectedModel)
  if (explicit) return explicit

  const configuredDefault = lookup(defaultModel)
  if (configuredDefault) return configuredDefault

  const firstProvider = available[0]
  const firstModel = firstProvider?.models[0]
  if (!firstProvider || !firstModel) return null
  return {
    provider: firstProvider,
    model: firstModel,
    ref: { provider_id: firstProvider.id, model_id: firstModel.id }
  }
}

/** 将所有已连接且含模型的供应商按 Provider 分组，并支持按供应商名、模型名或模型 ID 检索。 */
export function groupAvailableModelsByProvider(
  providers: readonly ProviderInfo[],
  query: string
): ProviderModelGroup[] {
  const q = query.trim().toLowerCase()
  const groups: ProviderModelGroup[] = []

  for (const provider of providers) {
    if (!provider.connected || provider.models.length === 0) continue
    const providerMatches =
      !q || provider.name.toLowerCase().includes(q) || provider.id.toLowerCase().includes(q)
    const models = providerMatches
      ? provider.models
      : provider.models.filter(
          (m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
        )
    if (models.length > 0) {
      groups.push({ provider, models })
    }
  }

  return groups
}
