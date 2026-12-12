import type { ApiProtocol, DiscoveredModel, InputModality } from '@tewio/protocol'
import { InvalidInputError } from '../shared/errors.ts'
import { authHeadersForProtocol, normalizeInputModalities } from '../shared/provider-protocol.ts'

/** 提取正整数数值字段，非正整数统一返回 null。 */
function readPositiveInt(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        return Math.round(value)
    }
    return null
}

/** 根据上游返回的模态/能力字段推断标准输入模态列表，未声明时默认返回 ['text']。 */
function inferInputModalities(item: Record<string, unknown>): InputModality[] {
    const arch = item.architecture as Record<string, unknown> | undefined
    if (arch && Array.isArray(arch.input_modalities)) {
        return normalizeInputModalities(arch.input_modalities)
    }
    const caps = item.capabilities as Record<string, unknown> | undefined
    if (caps && Array.isArray(caps.input)) {
        return normalizeInputModalities(caps.input)
    }
    if (caps && caps.vision === true) {
        return ['text', 'image']
    }
    if (item.supports_vision === true) {
        return ['text', 'image']
    }
    return ['text']
}

/**
 * 解析常见模型列表接口响应，依次兼容：
 * 1. OpenAI / OpenAI 兼容网关 / Anthropic 格式：`{ data: [...] }`
 * 2. Google Generative AI 与 Ollama 格式：`{ models: [...] }`
 */
function parseModelsPayload(payload: unknown): DiscoveredModel[] {
    if (!payload || typeof payload !== 'object') return []
    const record = payload as Record<string, unknown>
    const seen = new Set<string>()
    const out: DiscoveredModel[] = []

    const push = (m: DiscoveredModel): void => {
        const id = m.id.trim()
        if (!id || seen.has(id)) return
        seen.add(id)
        out.push({ ...m, id })
    }

    // OpenAI / OpenAI-compatible / Anthropic format: { data: [...] }
    if (Array.isArray(record.data)) {
        for (const raw of record.data) {
            if (!raw || typeof raw !== 'object') continue
            const item = raw as Record<string, unknown>
            const id = typeof item.id === 'string' ? item.id.trim() : ''
            if (!id) continue
            const displayName =
                typeof item.display_name === 'string' && item.display_name.trim()
                    ? item.display_name.trim()
                    : typeof item.name === 'string' && item.name.trim() && item.name.trim() !== id
                      ? item.name.trim()
                      : null
            const contextLimit =
                readPositiveInt(item.context_length) ??
                readPositiveInt(item.max_context_length) ??
                readPositiveInt(item.context_window) ??
                readPositiveInt(item.input_token_limit) ??
                null
            const outputLimit =
                readPositiveInt(item.max_output_tokens) ??
                readPositiveInt(item.max_completion_tokens) ??
                readPositiveInt(item.output_token_limit) ??
                null
            push({
                id,
                name: displayName,
                context_limit: contextLimit,
                output_limit: outputLimit,
                input_modalities: inferInputModalities(item)
            })
        }
    }

    // Google Generative AI & Ollama format: { models: [...] }
    if (out.length === 0 && Array.isArray(record.models)) {
        for (const raw of record.models) {
            if (!raw || typeof raw !== 'object') continue
            const item = raw as Record<string, unknown>
            const rawId =
                typeof item.model === 'string'
                    ? item.model
                    : typeof item.id === 'string'
                      ? item.id
                      : typeof item.name === 'string'
                        ? item.name
                        : ''
            const id = rawId.replace(/^models\//, '').trim()
            if (!id) continue
            const displayName =
                typeof item.displayName === 'string' && item.displayName.trim()
                    ? item.displayName.trim()
                    : null
            push({
                id,
                name: displayName,
                context_limit: readPositiveInt(item.inputTokenLimit) ?? null,
                output_limit: readPositiveInt(item.outputTokenLimit) ?? null,
                input_modalities: inferInputModalities(item)
            })
        }
    }

    return out.sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * 向兼容服务的 `{baseUrl}/models` 发起 GET 请求，按对应 API 协议附带鉴权头（10 秒超时），
 * 将上游响应归一化为 DiscoveredModel 列表。
 */
export async function discoverRemoteModels(options: {
    baseUrl: string
    apiProtocol: ApiProtocol
    apiKey?: string | null
}): Promise<DiscoveredModel[]> {
    const base = options.baseUrl.trim().replace(/\/+$/, '')
    const url = `${base}/models`
    const headers: Record<string, string> = {
        accept: 'application/json',
        ...authHeadersForProtocol(options.apiProtocol, options.apiKey),
        ...(options.apiProtocol === 'anthropic-messages'
            ? { 'anthropic-version': '2023-06-01' }
            : {})
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)

    let response: Response
    try {
        response = await fetch(url, {
            method: 'GET',
            headers,
            signal: controller.signal
        })
    } catch (err) {
        const msg =
            err instanceof Error && err.name === 'AbortError'
                ? '请求模型列表超时（10s）'
                : err instanceof Error
                  ? err.message
                  : String(err)
        throw new InvalidInputError(`无法连接 ${url}：${msg}`)
    } finally {
        clearTimeout(timer)
    }

    if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 200).trim()
        throw new InvalidInputError(
            `获取模型列表失败（HTTP ${response.status}）${detail ? `：${detail}` : ''}`
        )
    }

    let json: unknown
    try {
        json = await response.json()
    } catch {
        throw new InvalidInputError(`接口 ${url} 返回了无效的 JSON`)
    }

    return parseModelsPayload(json)
}
