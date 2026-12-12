import {
    ThinkingLevelSchema,
    type ApiProtocol,
    type InputModality,
    type ThinkingLevel
} from '@tewio/protocol'

export type ExplicitModelFields = ReadonlySet<string>

/** 按协议生成访问上游服务所需的鉴权头（用于 /models 自动发现，未提供 key 时返回空对象）。 */
export function authHeadersForProtocol(
    protocol: ApiProtocol,
    apiKey: string | null | undefined
): Record<string, string> {
    if (!apiKey) return {}
    if (protocol === 'anthropic-messages') return { 'x-api-key': apiKey }
    if (protocol === 'google-generative-ai') return { 'x-goog-api-key': apiKey }
    return { authorization: `Bearer ${apiKey}` }
}

export const THINKING_LEVEL_ORDER = ThinkingLevelSchema.options

/** 将思考等级列表去重并按 Pi 标准顺序（off -> max）排列。 */
export function normalizeThinkingLevels(levels: readonly ThinkingLevel[]): ThinkingLevel[] {
    const set = new Set(levels)
    return THINKING_LEVEL_ORDER.filter((l) => set.has(l))
}

/** Pi 原生支持的输入模态标准顺序（聊天模型始终包含 text）。 */
const INPUT_MODALITY_ORDER: readonly InputModality[] = ['text', 'image']

/**
 * 将上游或配置的输入模态归一化为 Pi 标准 InputModality 集合（text / image）：
 * 始终包含基础模态 text，并按标准顺序去重输出。
 */
export function normalizeInputModalities(raw: readonly unknown[] | undefined): InputModality[] {
    const set = new Set<InputModality>(['text'])
    if (Array.isArray(raw)) {
        for (const item of raw) {
            if (typeof item !== 'string') continue
            const lower = item.trim().toLowerCase()
            const kind = lower.split('/')[0]
            if (kind === 'image' || kind === 'vision') {
                set.add('image')
            }
        }
    }
    return INPUT_MODALITY_ORDER.filter((m) => set.has(m))
}
