import {
    ApiProtocolSchema,
    type CustomProviderModel,
    type DiscoverModelsRequest,
    type ParsedCustomProviderInput,
    type ProviderInfo,
    type ProviderModelInfo
} from '@tewio/protocol'
import { discoverRemoteModels } from '../clients/model-discovery.ts'
import type { PiHost } from '../engine/pi/host.ts'
import type { SerialLock } from '../shared/async.ts'
import { InvalidInputError, NotFoundError } from '../shared/errors.ts'
import {
    THINKING_LEVEL_ORDER,
    normalizeThinkingLevels,
    type ExplicitModelFields
} from '../shared/provider-protocol.ts'
import type {
    ModelsStore,
    ModelFields,
    ProviderCatalog,
    ProviderFields
} from '../storage/models-store.ts'
import type { SettingsService } from './settings-service.ts'

function identifier(raw: string): string {
    const value = raw.trim()
    if (!value || Object.hasOwn(Object.prototype, value))
        throw new InvalidInputError('Invalid identifier')
    return value
}

function editFields(
    input: CustomProviderModel,
    previous: ModelFields = {},
    current?: ProviderModelInfo,
    explicit: ExplicitModelFields = new Set(Object.keys(input))
): ModelFields {
    // 单模型更新以请求原始字段为准，避免协议解析补出的默认值覆盖已有配置。
    const fields = { ...previous }
    if (explicit.has('name')) fields.name = input.name ?? undefined
    if (explicit.has('context_limit')) fields.contextWindow = input.context_limit ?? undefined
    if (explicit.has('output_limit')) fields.maxTokens = input.output_limit ?? undefined
    if (explicit.has('input_modalities')) {
        fields.input = input.input_modalities.length ? input.input_modalities : undefined
    }
    if (!explicit.has('thinking_levels') && !explicit.has('reasoning')) return fields
    const selected = normalizeThinkingLevels(input.thinking_levels)
    const native = current?.native_variants
    const enabled =
        input.reasoning ?? (selected.length ? selected.some((level) => level !== 'off') : undefined)
    if (
        enabled &&
        native &&
        (!native.length || selected.some((level) => !native.includes(level)))
    ) {
        throw new InvalidInputError('不能启用内置模型不支持的推理等级')
    }
    // 相同的可选档位可能对应不同的上游参数。未改推理设置时保留整份手写映射。
    if (
        current?.configured &&
        input.reasoning === current.configured.reasoning &&
        selected.join() === current.configured.thinking_levels.join()
    )
        return fields
    fields.reasoning = enabled && native ? undefined : enabled
    delete fields.thinkingLevelMap
    if (enabled && selected.length) {
        const map: NonNullable<ModelFields['thinkingLevelMap']> = {}
        // Pi 用 null 禁用档位，省略则继承原生映射（例如 off → none）。
        // 自定义模型的 xhigh 和 max 需要显式映射才能启用。
        for (const level of native ?? THINKING_LEVEL_ORDER) {
            if (!selected.includes(level)) {
                map[level] = null
            }
            else if (previous.thinkingLevelMap?.[level]) {
                map[level] = previous.thinkingLevelMap[level]
            }
            else if (!native && (level === 'xhigh' || level === 'max')) {
                map[level] = level
            }
        }
        if (Object.keys(map).length) fields.thinkingLevelMap = map
    }
    return fields
}

function requireProvider(info?: ProviderInfo): ProviderInfo {
    if (!info) {
        throw new NotFoundError('Provider not found')
    }
    return info
}

/** 供应商用例：供应商目录、凭据、自定义模型配置、内置模型覆盖与模型发现。 */
export class ProviderService {
    constructor(
        private readonly options: {
            host: PiHost
            store: ModelsStore
            settings: SettingsService
            lock: SerialLock
        }
    ) {}

    list(): ProviderInfo[] {
        return this.options.host.providers
    }

    reload(): Promise<ProviderInfo[]> {
        const { host, store, lock, settings } = this.options
        return lock.run(async () => {
            const prepared = await store.reload((catalog, path) => host.prepare(catalog, path))
            prepared.publish()
            settings.clearUnavailableDefault()
            return this.list()
        })
    }

    private change<Result>(
        id: string,
        mutate: (catalog: ProviderCatalog, current: ProviderInfo | undefined) => void,
        result: (info: ProviderInfo | undefined) => Result
    ): Promise<Result> {
        const { host, store, lock, settings } = this.options
        return lock.run(async () => {
            const next = store.snapshot()
            mutate(
                next,
                this.list().find((provider) => provider.id === id)
            )
            const { prepared, response } = await store.save(next, async (path) => {
                const prepared = await host.prepare(next, path)
                return {
                    prepared,
                    response: result(prepared.providers.find((info) => info.id === id))
                }
            })
            prepared.publish()
            settings.clearUnavailableDefault()
            return response
        })
    }

    connectKey(raw: string, apiKey: string) {
        const id = identifier(raw)
        return this.change(
            id,
            (catalog, current) => {
                requireProvider(current)
                catalog.auth[id] = { type: 'api_key', key: apiKey }
            },
            requireProvider
        )
    }

    disconnect(raw: string) {
        const id = identifier(raw)
        return this.change(
            id,
            (catalog) => {
                delete catalog.auth[id]
            },
            () => undefined
        )
    }

    upsertCustomProvider(raw: string, input: ParsedCustomProviderInput) {
        const id = identifier(raw)
        return this.change(
            id,
            ({ config, auth }, current) => {
                if (current?.source === 'builtin')
                    throw new InvalidInputError('Provider ID conflicts with a built-in provider')
                const previous = config.providers[id]
                const models = input.models.map((model) => {
                    const original = previous?.models?.find((item) => item.id === model.id)
                    const info = current?.models.find((item) => item.id === model.id)
                    return { ...editFields(model, original, info), id: identifier(model.id) }
                })
                config.providers[id] = {
                    ...previous,
                    name: input.name,
                    baseUrl: input.base_url,
                    api: input.api_protocol,
                    models
                }
                if (input.api_key === null) delete auth[id]
                else if (input.api_key !== undefined)
                    auth[id] = { type: 'api_key', key: input.api_key }
            },
            requireProvider
        )
    }

    deleteCustomProvider(raw: string) {
        const id = identifier(raw)
        return this.change(
            id,
            ({ config, auth }, current) => {
                if (current?.source !== 'custom')
                    throw new NotFoundError('Custom provider not found')
                delete config.providers[id]
                delete auth[id]
            },
            () => undefined
        )
    }

    upsertModel(raw: string, model: CustomProviderModel, explicit: ExplicitModelFields) {
        const id = identifier(raw)
        const key = identifier(model.id)
        return this.change(
            id,
            ({ config }, current) => {
                const info = requireProvider(current).models.find((item) => item.id === key)
                const entry: ProviderFields = (config.providers[id] ??= {})
                // 空数组也代表内置模型，只是它不支持推理。只有新增的完整定义才写入 models。
                if (info?.native_variants) {
                    const overrides = (entry.modelOverrides ??= {})
                    overrides[key] = editFields(model, overrides[key], info, explicit)
                } else {
                    const models = (entry.models ??= [])
                    const index = models.findIndex((item) => item.id === key)
                    models[index < 0 ? models.length : index] = {
                        ...editFields(model, models[index], info, explicit),
                        id: key
                    }
                }
            },
            requireProvider
        )
    }

    deleteModel(raw: string, modelId: string) {
        const id = identifier(raw)
        const key = identifier(modelId)
        return this.change(
            id,
            ({ config }, current) => {
                const entry = config.providers[id]
                if (entry?.modelOverrides?.[key]) {
                    delete entry.modelOverrides[key]
                    if (!Object.keys(entry.modelOverrides).length) {
                        delete entry.modelOverrides
                    }
                } else if (entry?.models?.some((item) => item.id === key)) {
                    entry.models = entry.models.filter((item) => item.id !== key)
                    if (!entry.models.length) {
                        delete entry.models
                    }
                } else throw new NotFoundError('Custom model not found')
                if (current?.source === 'builtin' && !Object.keys(entry).length)
                    delete config.providers[id]
            },
            requireProvider
        )
    }

    async discoverModels(request: DiscoverModelsRequest) {
        if (!request.custom_provider_id) {
            if (!request.base_url)
                throw new InvalidInputError('base_url is required to discover models')
            return discoverRemoteModels({
                baseUrl: request.base_url,
                apiProtocol: ApiProtocolSchema.parse(request.api_protocol ?? 'openai-completions'),
                apiKey: request.api_key
            })
        }
        if (request.base_url || request.api_key)
            throw new InvalidInputError(
                'custom_provider_id cannot be combined with base_url or api_key'
            )
        const id = identifier(request.custom_provider_id)
        const provider = this.list().find((info) => info.id === id && info.source === 'custom')
        if (!provider?.base_url || !provider.api_protocol)
            throw new InvalidInputError('Custom provider not found or unsupported protocol')
        const credential = this.options.store.snapshot().auth[id]
        return discoverRemoteModels({
            baseUrl: provider.base_url,
            apiProtocol: provider.api_protocol,
            apiKey: credential?.type === 'api_key' ? credential.key : undefined
        })
    }
}
