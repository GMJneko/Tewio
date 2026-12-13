import type {
  ApiProtocol,
  CustomProviderInput,
  CustomProviderModel,
  DiscoveredModel,
  InputModality,
  LocalSettingsResponse,
  LocalSettingsUpdate,
  ModelRef,
  ProviderInfo,
  ProviderModelInfo,
  ThinkingLevel
} from './runtime-types'

export const API_PROTOCOL_OPTIONS: Array<{ value: ApiProtocol; label: string }> = [
  { value: 'openai-completions', label: 'OpenAI Chat Completions' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'anthropic-messages', label: 'Anthropic Messages' },
  { value: 'google-generative-ai', label: 'Google Generative AI' }
]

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

const THINKING_LEVEL_ORDER: readonly ThinkingLevel[] = THINKING_LEVEL_OPTIONS.map((o) => o.value)
const VARIANT_LABEL_MAP = Object.fromEntries(
  THINKING_LEVEL_OPTIONS.map((option) => [option.value, option.shortLabel])
)

/** 将推理等级 ID 格式化为中文易读标签（未知等级原样保留）。 */
export function formatVariantLabel(variantId: string): string {
  return VARIANT_LABEL_MAP[variantId] ?? variantId
}

/** 将思考等级列表去重并按标准顺序（off -> max）稳定排序。 */
export function normalizeThinkingLevels(levels: readonly ThinkingLevel[]): ThinkingLevel[] {
  const set = new Set(levels)
  return THINKING_LEVEL_ORDER.filter((l) => set.has(l))
}

/** 切换某个思考等级的选中状态，保持标准顺序输出。 */
export function toggleThinkingLevel(
  current: readonly ThinkingLevel[],
  target: ThinkingLevel
): ThinkingLevel[] {
  const next = new Set(current)
  if (next.has(target)) next.delete(target)
  else next.add(target)
  return THINKING_LEVEL_ORDER.filter((l) => next.has(l))
}

/** 将已选思考等级或 variants 格式化为简短摘要文案（空数组返回 null）。 */
export function formatThinkingLevelsSummary(variants: readonly string[]): string | null {
  if (variants.length === 0) return null
  const unique = Array.from(new Set(variants))
  if (
    unique.length === THINKING_LEVEL_ORDER.length &&
    THINKING_LEVEL_ORDER.every((l) => unique.includes(l))
  ) {
    return '全部档位（关闭 → Max）'
  }
  return unique.map(formatVariantLabel).join(' / ')
}

/** 模型输入模态选项（text 为聊天模型基础必选，image 可选）。 */
export const INPUT_MODALITY_OPTIONS: Array<{
  value: InputModality
  label: string
  shortLabel: string
  required?: boolean
}> = [
  { value: 'text', label: '文本', shortLabel: '文本', required: true },
  { value: 'image', label: '图片', shortLabel: '图片' }
]

const INPUT_MODALITY_ORDER: readonly InputModality[] = INPUT_MODALITY_OPTIONS.map((o) => o.value)
const INPUT_MODALITY_SHORT_LABEL_MAP: Record<InputModality, string> = {
  text: '文本',
  image: '图片'
}

/** 归一化输入模态列表：始终包含 text，并按标准顺序去重排列。 */
export function normalizeInputModalities(modalities: readonly InputModality[]): InputModality[] {
  const set = new Set<InputModality>(['text', ...modalities])
  return INPUT_MODALITY_ORDER.filter((m) => set.has(m))
}

/** 切换某个附加输入模态（text 为聊天必选基础项不可取消）。 */
export function toggleInputModality(
  current: readonly InputModality[],
  target: InputModality
): InputModality[] {
  if (target === 'text') return normalizeInputModalities(current)
  const next = new Set<InputModality>(['text', ...current])
  if (next.has(target)) next.delete(target)
  else next.add(target)
  return INPUT_MODALITY_ORDER.filter((m) => next.has(m))
}

/** 将已选输入模态格式化为简洁摘要（仅文本返回 null，便于展示「纯文本」徽标）。 */
export function formatExtraInputModalitiesSummary(
  modalities: readonly InputModality[]
): string | null {
  const extras = normalizeInputModalities(modalities).filter((m) => m !== 'text')
  if (extras.length === 0) return null
  return extras.map((m) => INPUT_MODALITY_SHORT_LABEL_MAP[m]).join(' / ')
}

/** 下拉选择器中优先置顶展示的常用内置供应商 ID（按顺序排序）。 */
export const POPULAR_PROVIDER_IDS: readonly string[] = [
  'deepseek',
  'openai',
  'anthropic',
  'google',
  'openrouter',
  'zhipuai',
  'alibaba',
  'moonshotai',
  'siliconflow',
  'mistral',
  'xai',
  'groq',
  'azure',
  'amazon-bedrock'
]

/** 将上下文 / 输出 token 上限格式化为易读标签（如 128000 -> "128k"，1000000 -> "1M"）。 */
export function formatContextLimit(contextTokens: number | null | undefined): string | null {
  if (contextTokens === null || contextTokens === undefined) return null
  if (!Number.isFinite(contextTokens) || contextTokens <= 0) return null
  if (contextTokens >= 1_000_000 && contextTokens % 1_000_000 === 0) {
    return `${contextTokens / 1_000_000}M`
  }
  if (contextTokens >= 1000) {
    return `${Math.round(contextTokens / 1000)}k`
  }
  return String(contextTokens)
}

/** 过滤支持 API Key 连接的内置供应商，按「热门置顶 > 已连接优先 > 名称字典序」排序。 */
export function filterAndRankProviders(
  providers: readonly ProviderInfo[],
  query: string
): ProviderInfo[] {
  const q = query.trim().toLowerCase()
  const popularRank = new Map(POPULAR_PROVIDER_IDS.map((id, idx) => [id, idx]))

  const matches = providers.filter(
    (p) =>
      p.source === 'builtin' &&
      p.supports_key &&
      (!q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q))
  )

  return [...matches].sort((a, b) => {
    const rankA = popularRank.get(a.id) ?? Number.MAX_SAFE_INTEGER
    const rankB = popularRank.get(b.id) ?? Number.MAX_SAFE_INTEGER
    if (rankA !== rankB) return rankA - rankB
    if (a.connected !== b.connected) return a.connected ? -1 : 1
    return a.name.localeCompare(b.name)
  })
}

export interface CustomModelFormDraft {
  originalId: string | null
  id: string
  name: string
  thinkingLevels: ThinkingLevel[]
  reasoning?: boolean | null
  nativeVariants?: ThinkingLevel[]
  explicitInput?: boolean
  contextLimit: string
  outputLimit: string
  inputModalities: InputModality[]
}

export interface CustomProviderFormDraft {
  originalId: string | null
  id: string
  name: string
  baseUrl: string
  apiProtocol: ApiProtocol
  hasApiKey: boolean
  apiKeyAction: 'keep' | 'clear' | 'set'
  apiKeyInput: string
  models: CustomProviderModel[]
}

export interface BuiltSettingsUpdate extends LocalSettingsUpdate {
  default_model: ModelRef | null
  skills: string[]
}

/** 将统一目录中的 ProviderModelInfo 还原为可编辑的 CustomProviderModel 规格。 */
export function providerModelToCustomModel(model: ProviderModelInfo): CustomProviderModel {
  // 表单只回填显式配置。把 Pi 的生效值填回去，会让一次改名也固定住原本继承的参数。
  if (model.configured) return model.configured
  if (model.native_variants)
    return {
      id: model.id,
      name: null,
      thinking_levels: [],
      context_limit: null,
      output_limit: null,
      input_modalities: []
    }
  return {
    id: model.id,
    name: model.name && model.name !== model.id ? model.name : null,
    thinking_levels: normalizeThinkingLevels(model.variants),
    context_limit: model.context_limit > 0 ? model.context_limit : null,
    output_limit: model.output_limit > 0 ? model.output_limit : null,
    input_modalities: normalizeInputModalities(model.input_modalities ?? ['text'])
  }
}

export function createEmptyCustomModelDraft(): CustomModelFormDraft {
  return {
    originalId: null,
    id: '',
    name: '',
    thinkingLevels: [],
    contextLimit: '',
    outputLimit: '',
    inputModalities: ['text']
  }
}

export function createEditCustomModelDraft(model: CustomProviderModel): CustomModelFormDraft {
  return {
    originalId: model.id,
    id: model.id,
    name: model.name ?? '',
    thinkingLevels: normalizeThinkingLevels(model.thinking_levels),
    reasoning: model.reasoning,
    explicitInput: model.input_modalities.length > 0,
    contextLimit: model.context_limit !== null ? String(model.context_limit) : '',
    outputLimit: model.output_limit !== null ? String(model.output_limit) : '',
    inputModalities: normalizeInputModalities(model.input_modalities)
  }
}

/** 校验并解析单个自定义模型表单草稿（校验非空 Model ID 与正整数上下文/输出上限）。 */
export function parseCustomModelDraft(draft: CustomModelFormDraft): CustomProviderModel {
  const cleanId = draft.id.trim()
  if (!cleanId) {
    throw new Error('Model ID 不能为空')
  }

  const parsePositiveIntField = (raw: string, label: string): number | null => {
    const trimmed = raw.trim()
    if (!trimmed) return null
    const parsed = Number(trimmed)
    if (!Number.isInteger(parsed) || parsed <= 0) {
      throw new Error(`${label} 必须是大于 0 的整数`)
    }
    return parsed
  }

  return {
    id: cleanId,
    name: draft.name.trim() || null,
    thinking_levels: normalizeThinkingLevels(draft.thinkingLevels),
    reasoning: draft.reasoning,
    context_limit: parsePositiveIntField(draft.contextLimit, '上下文大小'),
    output_limit: parsePositiveIntField(draft.outputLimit, '最大输出'),
    input_modalities:
      draft.explicitInput || draft.inputModalities.includes('image')
        ? normalizeInputModalities(draft.inputModalities)
        : []
  }
}

export function discoveredToCustomModel(m: DiscoveredModel): CustomProviderModel {
  return {
    id: m.id,
    name: m.name,
    thinking_levels: [],
    context_limit: m.context_limit,
    output_limit: m.output_limit,
    input_modalities: normalizeInputModalities(m.input_modalities)
  }
}

export function createEmptyCustomProviderDraft(): CustomProviderFormDraft {
  return {
    originalId: null,
    id: '',
    name: '',
    baseUrl: '',
    apiProtocol: 'openai-completions',
    hasApiKey: false,
    apiKeyAction: 'keep',
    apiKeyInput: '',
    models: []
  }
}

export function createEditCustomProviderDraft(provider: ProviderInfo): CustomProviderFormDraft {
  return {
    originalId: provider.id,
    id: provider.id,
    name: provider.name,
    baseUrl: provider.base_url ?? '',
    apiProtocol: provider.api_protocol ?? 'openai-completions',
    hasApiKey: provider.has_api_key,
    apiKeyAction: 'keep',
    apiKeyInput: '',
    models: provider.models.map(providerModelToCustomModel)
  }
}

/** 根据供应商名称或 Base URL 主机名自动生成不与现有/内置 ID 冲突的唯一 slug。 */
export function deriveCustomProviderId(
  name: string,
  baseUrl: string,
  existingIds: ReadonlySet<string>
): string {
  const slugify = (raw: string): string =>
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')

  let base = slugify(name)
  if (!base && baseUrl) {
    try {
      base = slugify(new URL(baseUrl).hostname)
    } catch {
      base = ''
    }
  }
  if (!base) base = 'custom'

  let candidate = base
  let suffix = 2
  while (existingIds.has(candidate)) {
    candidate = `${base}-${suffix}`
    suffix += 1
  }
  return candidate
}

/**
 * 校验并构造单个自定义兼容服务的 PUT 载荷：
 * - 校验名称、Base URL 与 ID 冲突（含所有已存在的内置与自定义 ID）；
 * - 若对已配密钥的自定义服务改名且未重新输入或清除密钥，显式拦截以防凭据丢失。
 */
export function buildCustomProviderUpsertPayload(
  draft: CustomProviderFormDraft,
  existingProviderIds: ReadonlySet<string>
): { providerId: string; isRenaming: boolean; payload: CustomProviderInput } {
  const cleanName = draft.name.trim()
  const cleanBaseUrl = draft.baseUrl.trim()
  const cleanApiKey = draft.apiKeyInput.trim()

  if (!cleanName) {
    throw new Error('供应商名称不能为空')
  }
  if (
    !cleanBaseUrl ||
    (!cleanBaseUrl.startsWith('http://') && !cleanBaseUrl.startsWith('https://'))
  ) {
    throw new Error('Base URL 必须以 http:// 或 https:// 开头')
  }

  const takenIds = new Set<string>(existingProviderIds)
  if (draft.originalId) takenIds.delete(draft.originalId)

  const cleanId = draft.id.trim() || deriveCustomProviderId(cleanName, cleanBaseUrl, takenIds)

  if (takenIds.has(cleanId)) {
    throw new Error(`供应商 ID「${cleanId}」已被占用，请更换其他 ID`)
  }

  const isRenaming = draft.originalId !== null && draft.originalId !== cleanId
  if (isRenaming && draft.hasApiKey && draft.apiKeyAction === 'keep') {
    throw new Error('修改供应商 ID 后无法自动迁移已保存的 API Key，请重新输入新密钥或点击清除')
  }

  const payload: CustomProviderInput = {
    name: cleanName,
    base_url: cleanBaseUrl,
    api_protocol: draft.apiProtocol,
    models: draft.models.map((m) => ({ ...m }))
  }
  if (draft.apiKeyAction === 'set' && cleanApiKey.length > 0) {
    payload.api_key = cleanApiKey
  } else if (draft.apiKeyAction === 'clear') {
    payload.api_key = null
  }

  return { providerId: cleanId, isRenaming, payload }
}

/** 基于已有自定义兼容服务构造「仅更新模型列表、保留原密钥」的 PUT 载荷。 */
export function buildCustomProviderPayloadWithModels(
  provider: ProviderInfo,
  models: readonly CustomProviderModel[]
): CustomProviderInput {
  if (!provider.base_url) {
    throw new Error(`自定义供应商「${provider.id}」缺少 Base URL`)
  }
  return {
    name: provider.name,
    base_url: provider.base_url,
    api_protocol: provider.api_protocol ?? 'openai-completions',
    models: models.map((m) => ({ ...m }))
  }
}

/** 构造更新全局默认模型的设置载荷（同时适用于内置供应商与自定义兼容服务），保留既有 Skill 路径。 */
export function buildSettingsUpdateWithDefaultModel(
  current: LocalSettingsResponse | null,
  defaultModel: ModelRef | null
): BuiltSettingsUpdate {
  return {
    default_model: defaultModel,
    skills: current?.skills ?? []
  }
}

/** 构造更新自定义 Skill 扫描目录列表的设置载荷，同时保留全局默认模型。 */
export function buildSettingsUpdateWithSkills(
  current: LocalSettingsResponse | null,
  skills: string[]
): BuiltSettingsUpdate {
  return {
    default_model: current?.default_model ?? null,
    skills
  }
}
