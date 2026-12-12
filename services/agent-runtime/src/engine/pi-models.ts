import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
    InMemoryCredentialStore,
    InMemoryModelsStore,
    getSupportedThinkingLevels,
    type Api,
    type Model
} from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import {
    ApiProtocolSchema,
    type ModelEndpointInput,
    type ProviderInfo,
    type ProviderModelInfo,
    type ThinkingLevel
} from '@tewio/protocol'
import { InvalidInputError } from '../shared/errors.ts'
import { normalizeInputModalities } from '../shared/provider-protocol.ts'
import { writeJsonFileAtomic } from '../storage/json-file.ts'
import type { ProviderCatalog } from '../storage/models-store.ts'

function levels(model: Model<Api>): ThinkingLevel[] {
    return model.reasoning ? getSupportedThinkingLevels(model) : []
}

async function createModels(modelsPath: string | null, auth: ProviderCatalog['auth']) {
    // 每个运行时持有独立的凭据快照，密钥轮换不影响已启动会话的后续请求。
    const credentials = new InMemoryCredentialStore()
    for (const [id, credential] of Object.entries(auth)) {
        await credentials.modify(id, async () => structuredClone(credential))
    }
    const runtime = await ModelRuntime.create({
        modelsPath,
        credentials,
        modelsStore: new InMemoryModelsStore(),
        allowModelNetwork: false,
        refreshOnCreate: true
    })
    const error = runtime.getError()
    if (error) throw new InvalidInputError(error)
    return runtime
}

function resolveModel(runtime: ModelRuntime, providerId: string, modelId: string) {
    const model = runtime.getModel(providerId, modelId)
    if (!model) throw new InvalidInputError(`Model '${providerId}/${modelId}' not found`)
    if (!runtime.hasConfiguredAuth(providerId)) {
        throw new InvalidInputError(`供应商 ${providerId} 未配置可用凭据，请先设置 API Key`)
    }
    return { modelRuntime: runtime, model }
}

async function resolveEndpoint(endpoint: ModelEndpointInput) {
    const id = endpoint.provider || `tewio-ephemeral-${endpoint.api_protocol}`
    if (!endpoint.base_url && !endpoint.provider) {
        throw new InvalidInputError('endpoint requires base_url or provider')
    }
    if (!endpoint.base_url) {
        const runtime = await createModels(null, {})
        if (endpoint.api_key) await runtime.setRuntimeApiKey(id, endpoint.api_key)
        return resolveModel(runtime, id, endpoint.model)
    }
    if (!endpoint.api_key) throw new InvalidInputError('自定义推理端点需要 API Key')
    // 单次端点也走 Pi 的配置加载流程以复用原生默认值。临时文件只含模型定义，密钥单独传入。
    const dir = mkdtempSync(join(tmpdir(), 'tewio-endpoint-'))
    try {
        const path = join(dir, 'models.json')
        const model = {
            id: endpoint.model,
            name: endpoint.display_name ?? undefined,
            input: endpoint.input_modalities,
            contextWindow: endpoint.context_limit ?? undefined,
            maxTokens: endpoint.output_limit ?? undefined
        }
        writeJsonFileAtomic(path, {
            providers: {
                [id]: { api: endpoint.api_protocol, baseUrl: endpoint.base_url, models: [model] }
            }
        })
        const runtime = await createModels(path, {
            [id]: { type: 'api_key', key: endpoint.api_key }
        })
        return resolveModel(runtime, id, model.id)
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
}

export class PiModels {
    private constructor(
        private readonly modelRuntime: ModelRuntime,
        readonly providers: ProviderInfo[]
    ) {}

    static async prepare(catalog: ProviderCatalog, path: string | null, native: ModelRuntime) {
        const runtime = await createModels(path, catalog.auth)
        const providers = runtime.getProviders().map((provider): ProviderInfo => {
            const id = provider.id
            const config = Object.hasOwn(catalog.config.providers, id)
                ? catalog.config.providers[id]
                : undefined
            const custom = !native.getProvider(id)
            const protocol = ApiProtocolSchema.safeParse(config?.api)
            const auth = runtime.getProviderAuthStatus(id)
            const storedKey = catalog.auth[id]?.type === 'api_key'
            const models = runtime
                .getModels(id)
                .map((model): ProviderModelInfo => {
                    const base = native.getModel(id, model.id)
                    const definition = config?.models?.find((item) => item.id === model.id)
                    const override = config?.modelOverrides?.[model.id]
                    const fields = definition ?? override
                    const variants = levels(model)
                    return {
                        id: model.id,
                        provider_id: id,
                        name: model.name || model.id,
                        context_limit: model.contextWindow,
                        output_limit: model.maxTokens,
                        variants,
                        input_modalities: normalizeInputModalities(model.input),
                        is_custom: Boolean(fields),
                        native_variants: base && !definition ? levels(base) : undefined,
                        configured: fields
                            ? {
                                  id: model.id,
                                  name: fields.name ?? null,
                                  context_limit: fields.contextWindow ?? null,
                                  output_limit: fields.maxTokens ?? null,
                                  reasoning: fields.reasoning ?? null,
                                  thinking_levels: fields.thinkingLevelMap ? variants : [],
                                  input_modalities: fields.input ?? []
                              }
                            : undefined
                    }
                })
                .sort((left, right) => left.name.localeCompare(right.name))
            return {
                id,
                name: provider.name || id,
                source: custom ? 'custom' : 'builtin',
                connected: auth.configured,
                connection_type: !auth.configured
                    ? null
                    : auth.source === 'environment'
                      ? 'env'
                      : auth.source === 'stored' || auth.source === 'runtime' || storedKey
                        ? 'credential'
                        : 'builtin',
                credential_id: storedKey ? id : null,
                supports_key: Boolean(provider.auth.apiKey),
                has_api_key: storedKey,
                base_url: custom ? (config?.baseUrl ?? null) : null,
                api_protocol: custom && protocol.success ? protocol.data : null,
                models
            }
        })
        providers.sort(
            (left, right) =>
                Number(right.connected) - Number(left.connected) ||
                left.name.localeCompare(right.name)
        )
        return new PiModels(runtime, providers)
    }

    // 用未加载用户覆盖的目录判断模型来源和原生能力，否则被禁用的档位将无法重新启用。
    static nativeCatalog() {
        return createModels(null, {})
    }

    async close(): Promise<void> {
        await this.modelRuntime.settleCredentialWrites()
    }

    async resolveSessionModel(
        modelRef: { providerId: string; modelId: string } | null,
        endpoint: ModelEndpointInput | null
    ) {
        if (endpoint) return resolveEndpoint(endpoint)
        if (modelRef) return resolveModel(this.modelRuntime, modelRef.providerId, modelRef.modelId)
        const model = this.modelRuntime.getAvailableSnapshot()[0]
        if (!model) throw new InvalidInputError('没有可用的模型，请先配置 API Key')
        return { modelRuntime: this.modelRuntime, model }
    }
}
