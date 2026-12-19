import { z } from 'zod'

export const RuntimeModeSchema = z.enum(['local', 'cloud'])
export type RuntimeMode = z.infer<typeof RuntimeModeSchema>

/** Pi 原生标准推理强度枚举（与 @earendil-works/pi-ai ModelThinkingLevel 1:1 对齐）。 */
export const ThinkingLevelSchema = z.enum([
    'off',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max'
])
export type ThinkingLevel = z.infer<typeof ThinkingLevelSchema>

/** Pi 原生支持的模型输入模态（与 @earendil-works/pi-ai ModelInputModality 对齐）。 */
export const InputModalitySchema = z.enum(['text', 'image'])
export type InputModality = z.infer<typeof InputModalitySchema>

export const ApiProtocolSchema = z.enum([
    'openai-completions',
    'openai-responses',
    'anthropic-messages',
    'google-generative-ai'
])
export type ApiProtocol = z.infer<typeof ApiProtocolSchema>

export const SessionStatusSchema = z.enum([
    'idle',
    'running',
    'waiting_interaction',
    'failed',
    'aborted'
])
export type SessionStatus = z.infer<typeof SessionStatusSchema>

export const HealthResponseSchema = z.object({
    status: z.literal('ok'),
    mode: RuntimeModeSchema,
    version: z.string(),
    engine: z.literal('pi-coding-agent')
})
export type HealthResponse = z.infer<typeof HealthResponseSchema>

const HttpBaseUrlSchema = z
    .string()
    .trim()
    .refine(
        (value) => {
            if (!URL.canParse(value)) return false
            const url = new URL(value)
            return (
                ['http:', 'https:'].includes(url.protocol) &&
                !url.username &&
                !url.password &&
                !url.search &&
                !url.hash
            )
        },
        {
            message: 'base_url must be HTTP(S) without credentials, query or fragment'
        }
    )

function hasValidProviderOrBaseUrl(p: {
    api_key?: string | null
    base_url?: string | null
    provider?: string | null
}): boolean {
    return !(p.api_key && !p.base_url && !p.provider)
}

const PROVIDER_OR_BASE_URL_ERROR = {
    message: 'provider is required when api_key is set without base_url'
}

/** 单个自定义模型的可配置元数据。 */
export const CustomProviderModelSchema = z.object({
    id: z.string().trim().min(1, 'model id is required'),
    name: z.string().trim().min(1).nullable().optional().default(null),
    reasoning: z.boolean().nullable().optional(),
    thinking_levels: z.array(ThinkingLevelSchema).optional().default([]),
    context_limit: z.number().int().positive().nullable().optional().default(null),
    output_limit: z.number().int().positive().nullable().optional().default(null),
    input_modalities: z.array(InputModalitySchema).optional().default([])
})
export type CustomProviderModel = z.infer<typeof CustomProviderModelSchema>
export type CustomProviderModelInput = z.input<typeof CustomProviderModelSchema>

/** 单次运行的模型端点参数（云端模式直传，或显式覆盖端点）。 */
export const ModelEndpointInputSchema = z
    .object({
        model: z.string().trim().min(1, 'model is required'),
        provider: z.string().trim().min(1).nullable().optional().default(null),
        base_url: HttpBaseUrlSchema.nullable().optional().default(null),
        api_protocol: ApiProtocolSchema.optional().default('openai-completions'),
        api_key: z.string().min(1).nullable().optional().default(null),
        display_name: z.string().trim().min(1).nullable().optional().default(null),
        context_limit: z.number().int().positive().nullable().optional().default(null),
        output_limit: z.number().int().positive().nullable().optional().default(null),
        input_modalities: z.array(InputModalitySchema).optional().default(['text'])
    })
    .refine(hasValidProviderOrBaseUrl, PROVIDER_OR_BASE_URL_ERROR)
export type ModelEndpointInput = z.infer<typeof ModelEndpointInputSchema>

/** 更新自定义兼容服务的入参。 */
export const CustomProviderInputSchema = z.object({
    name: z.string().trim().min(1, 'provider name is required'),
    base_url: HttpBaseUrlSchema,
    api_protocol: ApiProtocolSchema.optional().default('openai-completions'),
    /** 省略保留已有密钥；传 null 清除；传非空字符串设置或轮换。 */
    api_key: z.string().min(1).nullable().optional(),
    models: z.array(CustomProviderModelSchema).optional().default([])
})
export type CustomProviderInput = z.input<typeof CustomProviderInputSchema>
export type ParsedCustomProviderInput = z.infer<typeof CustomProviderInputSchema>

/** 远端 /models 自动拉取请求：支持未保存前直传连接参数，或传 custom_provider_id 复用本机已存密钥。 */
export const DiscoverModelsRequestSchema = z.object({
    custom_provider_id: z.string().trim().min(1).nullable().optional().default(null),
    base_url: HttpBaseUrlSchema.nullable().optional().default(null),
    api_protocol: ApiProtocolSchema.optional().default('openai-completions'),
    api_key: z.string().trim().min(1).nullable().optional().default(null)
})
export type DiscoverModelsRequest = z.input<typeof DiscoverModelsRequestSchema>

export const DiscoveredModelSchema = z.object({
    id: z.string(),
    name: z.string().nullable(),
    context_limit: z.number().int().positive().nullable(),
    output_limit: z.number().int().positive().nullable(),
    input_modalities: z.array(InputModalitySchema)
})
export type DiscoveredModel = z.infer<typeof DiscoveredModelSchema>

export const SessionKindSchema = z.enum(['normal', 'ephemeral'])
export type SessionKind = z.infer<typeof SessionKindSchema>

export const SessionSummarySchema = z.object({
    kind: SessionKindSchema,
    session_id: z.string(),
    workspace_dir: z.string(),
    title: z.string(),
    /** 标识会话标题是否仍在后台生成中，仅生成期间返回。即使会话已空闲，客户端仍需刷新摘要，直到该字段消失。 */
    title_pending: z.literal(true).optional(),
    status: SessionStatusSchema,
    created_at: z.string(),
    updated_at: z.string()
})
export type SessionSummary = z.infer<typeof SessionSummarySchema>

/** 重命名会话请求体。会话标题为单行文本；重命名不改变会话的最后活动时间。 */
export const RenameSessionRequestSchema = z.object({
    title: z.string().trim().min(1).max(80).regex(/^[^\r\n]+$/)
})
export type RenameSessionRequest = z.infer<typeof RenameSessionRequestSchema>

/** 指定消息时包含该条完整回复。省略消息 ID 时只能复制空闲会话的末尾。 */
export const ForkSessionRequestSchema = z.strictObject({
    kind: SessionKindSchema.optional(),
    message_id: z.string().trim().min(1).optional(),
    /** 临时会话首次调用模型时在用户问题之前插入，仅对这次请求可见。 */
    initial_message: z.string().trim().min(1).optional()
}).refine(({ kind, initial_message }) => !initial_message || kind === 'ephemeral',
    'initial_message requires an ephemeral session')
export type ForkSessionRequest = z.infer<typeof ForkSessionRequestSchema>

/** 统一的模型引用（同时适用于 Pi 内置供应商与本地自定义兼容服务）。 */
export const ModelRefSchema = z.object({
    provider_id: z.string().trim().min(1, 'provider_id is required'),
    model_id: z.string().trim().min(1, 'model_id is required')
})
export type ModelRef = z.infer<typeof ModelRefSchema>

/** 统一模型目录项。 */
export const ProviderModelInfoSchema = z.object({
    id: z.string(),
    provider_id: z.string(),
    name: z.string(),
    context_limit: z.number(),
    output_limit: z.number(),
    /** 该模型支持的思考/推理等级列表（如 off/minimal/low/medium/high/xhigh/max）。 */
    variants: z.array(ThinkingLevelSchema).optional().default([]),
    /** 该模型支持的输入模态集合。 */
    input_modalities: z.array(InputModalitySchema).optional().default(['text']),
    /** 是否由本地自定义添加或覆盖（用于前端区分可编辑/删除的自定义模型）。 */
    is_custom: z.boolean().optional().default(false),
    configured: CustomProviderModelSchema.optional(),
    native_variants: z.array(ThinkingLevelSchema).optional()
})
export type ProviderModelInfo = z.infer<typeof ProviderModelInfoSchema>

/** 统一供应商目录项（涵盖 Pi 内置供应商与本地自定义兼容服务）。 */
export const ProviderInfoSchema = z.object({
    id: z.string(),
    name: z.string(),
    source: z.enum(['builtin', 'custom']),
    connected: z.boolean(),
    connection_type: z.enum(['credential', 'env', 'builtin', 'custom']).nullable(),
    credential_id: z.string().nullable(),
    supports_key: z.boolean(),
    has_api_key: z.boolean(),
    base_url: z.string().nullable(),
    api_protocol: ApiProtocolSchema.nullable(),
    models: z.array(ProviderModelInfoSchema)
})
export type ProviderInfo = z.infer<typeof ProviderInfoSchema>

export const ConnectProviderRequestSchema = z.object({
    api_key: z.string().trim().min(1, 'api_key is required')
})
export type ConnectProviderRequest = z.infer<typeof ConnectProviderRequestSchema>

/** 限制进入 JSON 请求和队列的原图体积，实际发送尺寸由 Pi 按模型要求处理。 */
export const MAX_MESSAGE_IMAGES = 4
export const MAX_IMAGE_BYTES = 12 * 1024 * 1024
export const ImageMimeTypeSchema = z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const MessageImageSchema = z.object({
    mimeType: ImageMimeTypeSchema,
    data: z.base64().min(1).max((MAX_IMAGE_BYTES / 3) * 4)
})
export type MessageImage = z.infer<typeof MessageImageSchema>
const MessageImagesSchema = z.array(MessageImageSchema).max(MAX_MESSAGE_IMAGES).optional()

export const StartSessionRequestSchema = z.object({
    prompt: z.string().trim(),
    images: MessageImagesSchema,
    workspace_dir: z.string().trim().min(1).nullable().optional().default(null),
    model: ModelRefSchema.nullable().optional().default(null),
    endpoint: ModelEndpointInputSchema.nullable().optional().default(null),
    /** 会话推理等级（对齐 Pi ModelThinkingLevel：off/minimal/low/medium/high/xhigh/max）。 */
    thinking_level: ThinkingLevelSchema.nullable().optional().default(null),
    skills: z.array(z.string().trim().min(1)).optional()
}).refine(({ prompt, images }) => prompt || images?.length, 'prompt or images required')
export type StartSessionRequest = z.input<typeof StartSessionRequestSchema>
export type ParsedStartSessionRequest = z.infer<typeof StartSessionRequestSchema>

export const StartSessionResponseSchema = z.object({
    executionId: z.string(),
    session_id: z.string(),
    status: SessionStatusSchema
})
export type StartSessionResponse = z.infer<typeof StartSessionResponseSchema>

export const MessageControlRequestSchema = z.object({
    message: z.string().trim(),
    images: MessageImagesSchema
}).refine(({ message, images }) => message || images?.length, 'message or images required')
export type MessageControlRequest = z.infer<typeof MessageControlRequestSchema>

// --- Unified HITL Interaction Contract (AskUserQuestion active; permission reserved) ---

export const InteractionKindSchema = z.enum(['question', 'permission'])
export type InteractionKind = z.infer<typeof InteractionKindSchema>

export const AskUserQuestionOptionSchema = z.object({
    value: z.string().trim().min(1),
    label: z.string().trim().min(1),
    description: z.string().optional()
})
export type AskUserQuestionOption = z.infer<typeof AskUserQuestionOptionSchema>

export const AskUserQuestionItemSchema = z.object({
    id: z.string().trim().min(1),
    header: z.string().optional(),
    question: z.string().trim().min(1),
    type: z.enum(['single_select', 'multi_select', 'text', 'boolean']).default('single_select'),
    options: z.array(AskUserQuestionOptionSchema).optional().default([]),
    allow_custom: z.boolean().optional().default(true)
})
export type AskUserQuestionItem = z.infer<typeof AskUserQuestionItemSchema>

export const QuestionInteractionRequestSchema = z.object({
    id: z.string(),
    session_id: z.string(),
    kind: z.literal('question'),
    title: z.string().optional(),
    questions: z.array(AskUserQuestionItemSchema).min(1)
})
export type QuestionInteractionRequest = z.infer<typeof QuestionInteractionRequestSchema>

/** 预留的权限审批交互结构（当前不主动触发，后续接入权限审批时直接复用同一套交互通道）。 */
export const PermissionInteractionRequestSchema = z.object({
    id: z.string(),
    session_id: z.string(),
    kind: z.literal('permission'),
    action: z.string(),
    tool_name: z.string().optional(),
    message: z.string().optional(),
    resources: z.array(z.string()).optional().default([]),
    metadata: z.record(z.string(), z.unknown()).optional()
})
export type PermissionInteractionRequest = z.infer<typeof PermissionInteractionRequestSchema>

export const InteractionRequestSchema = z.discriminatedUnion('kind', [
    QuestionInteractionRequestSchema,
    PermissionInteractionRequestSchema
])
export type InteractionRequest = z.infer<typeof InteractionRequestSchema>

export const InteractionAnswerValueSchema = z.union([z.string(), z.boolean(), z.array(z.string())])
export type InteractionAnswerValue = z.infer<typeof InteractionAnswerValueSchema>

export const PermissionDecisionSchema = z.enum(['once', 'always', 'reject'])
export type PermissionDecision = z.infer<typeof PermissionDecisionSchema>

export const InteractionReplyRequestSchema = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('question'),
        answers: z.record(z.string(), InteractionAnswerValueSchema)
    }),
    z.object({
        kind: z.literal('permission'),
        decision: PermissionDecisionSchema,
        message: z.string().trim().min(1).optional()
    })
])
export type InteractionReplyRequest = z.infer<typeof InteractionReplyRequestSchema>

export const InteractionCancelRequestSchema = z.object({
    reason: z.string().trim().min(1).optional()
})
export type InteractionCancelRequest = z.infer<typeof InteractionCancelRequestSchema>

export const LocalSettingsResponseSchema = z.object({
    default_model: ModelRefSchema.nullable(),
    skills: z.array(z.string())
})
export type LocalSettingsResponse = z.infer<typeof LocalSettingsResponseSchema>

export const LocalSettingsUpdateSchema = z.object({
    default_model: ModelRefSchema.nullable().optional().default(null),
    skills: z.array(z.string().trim().min(1)).optional().default([])
})
export type LocalSettingsUpdate = z.input<typeof LocalSettingsUpdateSchema>

/** 定义 Slash 命令菜单中的调用名、说明和来源。调用名不含开头的 /。 */
export const CommandInfoSchema = z.object({
    name: z.string(),
    description: z.string().optional(),
    source: z.enum(['builtin', 'extension', 'prompt', 'skill'])
})
export type CommandInfo = z.infer<typeof CommandInfoSchema>

/** 返回包含斜杠的命令前缀，例如 /skill:review。 */
export function slashCommandToken(text: string): string {
    if (!text.startsWith('/') || text.startsWith('//')) return ''
    return text.split(/\s/, 1)[0]!
}

/** 按实际调用规则匹配完整命令。Skill 和 Extension 只接受普通空格分隔参数。 */
export function matchSlashCommand(text: string, commands: readonly CommandInfo[]): CommandInfo | undefined {
    const token = slashCommandToken(text)
    if (token.length < 2) return
    const name = token.slice(1)
    const command = commands.find(item => item.name === name)
    if (command?.source === 'skill' || command?.source === 'extension') {
        if (text.length > token.length && text[token.length] !== ' ') return
    }
    return command
}

export const SkillInfoSchema = z.object({
    name: z.string(),
    description: z.string(),
    path: z.string(),
    source: z.enum(['builtin', 'global', 'workspace', 'configured', 'package'])
})
export type SkillInfo = z.infer<typeof SkillInfoSchema>

/** 添加 Plugin 的请求。source 为本地绝对路径，或 npm 包名、来源串、Pi 安装命令。 */
export const PluginInstallSchema = z.strictObject({
    kind: z.enum(['local', 'npm']),
    source: z.string().trim().min(1)
})
export type PluginInstall = z.infer<typeof PluginInstallSchema>

/** PUT /plugins/:id 全量替换包内停用的资源 ID，空数组表示全部启用。 */
export const PluginSelectionSchema = z.strictObject({
    disabled: z.array(z.string().min(1))
})
export type PluginSelection = z.infer<typeof PluginSelectionSchema>

const PluginSummarySchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().optional()
})

/**
 * 用户安装的 Plugin 详情，包含来源、版本及各项资源的启停状态。读取失败时由 error 描述原因。
 * enabled 表示用户的启停选择，当前工作区实际可用的 Skill 由 GET /skills 返回。
 */
export const InstalledPluginSchema = PluginSummarySchema.extend({
    kind: PluginInstallSchema.shape.kind,
    source: z.string(),
    version: z.string().optional(),
    resources: z.array(z.object({
        id: z.string(),
        kind: z.enum(['extension', 'skill', 'prompt']),
        name: z.string(),
        enabled: z.boolean()
    })),
    error: z.string().optional()
})
export type InstalledPlugin = z.infer<typeof InstalledPluginSchema>

/** GET /plugins 返回的全局 Plugin 目录，按内置和用户安装两类分组。 */
export const PluginCatalogSchema = z.object({
    builtin: z.array(PluginSummarySchema),
    installed: z.array(InstalledPluginSchema)
})
export type PluginCatalog = z.infer<typeof PluginCatalogSchema>

export const ErrorResponseSchema = z.object({
    error: z.object({
        code: z.string(),
        message: z.string()
    })
})
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>
