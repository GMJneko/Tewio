import { join } from 'node:path'
import { listPiCommands } from './commands.ts'
import { PiSession } from './session.ts'
import { decodeSessionEntries } from './message-mapper.ts'
import type { InteractionRequester } from '../../shared/interaction.ts'
import type { SessionStore, StoredSessionEntries } from '../../storage/session-store.ts'
import {
    BUILTIN_EXTENSIONS,
    createSessionBuiltinTools,
    type McpRegistration
} from '../../extensions/index.ts'
import {
    createAgentSessionFromServices,
    createAgentSessionRuntime,
    DefaultResourceLoader,
    ExtensionRunner,
    ModelRegistry,
    SessionManager,
    SettingsManager,
    type ExtensionFactory,
    type LoadSkillsResult
} from '@earendil-works/pi-coding-agent'
import type { ModelEndpointInput, ThinkingLevel } from '@tewio/protocol'
import type { ProviderCatalog } from '../../storage/models-store.ts'
import { createMcpExtensions } from './mcp.ts'
import { PiModels } from './models.ts'
import { InvalidInputError } from '../../shared/errors.ts'

export interface PiHostOptions {
    agentDir: string
    promptsDir: string | null
    extensions?: readonly ExtensionFactory[]
}

interface PiResources {
    mcpServers?: readonly McpRegistration[]
    skills: LoadSkillsResult
    extensionPaths: string[]
    promptPaths: string[]
}

export interface CreateSessionExecutionOptions extends PiResources {
    sessionId: string
    workspaceDir: string
    gate: InteractionRequester
    store: SessionStore
    history?: StoredSessionEntries
    takeInitialMessage?: () => string | undefined
    modelRef: { providerId: string; modelId: string } | null
    endpoint: ModelEndpointInput | null
    thinkingLevel: ThinkingLevel | null
}

/** 管理 Pi 模型目录，为 SessionService 提供 Slash 命令查询和会话创建能力。 */
export class PiHost {
    private models!: PiModels
    private native?: Awaited<ReturnType<typeof PiModels.nativeCatalog>>

    constructor(private readonly options: PiHostOptions) {}

    get providers() {
        return this.models.providers
    }

    async prepare(catalog: ProviderCatalog, path: string | null) {
        this.native ??= await PiModels.nativeCatalog()
        const models = await PiModels.prepare(catalog, path, this.native)
        return {
            providers: models.providers,
            publish: () => {
                this.models = models
            }
        }
    }

    async close(): Promise<void> {
        await this.models.close()
    }

    /**
     * 返回指定工作区的 Slash 命令列表。查询时会执行已启用的 ExtensionFactory 来注册命令，
     * 但不会启动会话，也不需要模型凭据。
     */
    async listCommands(workspaceDir: string | null, resources: PiResources) {
        const { resourceLoader } = await this.loadResources(workspaceDir, resources)
        const { extensions, runtime } = resourceLoader.getExtensions()
        const cwd = workspaceDir ?? this.options.agentDir
        const runner = new ExtensionRunner(
            extensions,
            runtime,
            cwd,
            SessionManager.inMemory(cwd),
            new ModelRegistry(this.native!)
        )
        return listPiCommands(runner, resourceLoader)
    }

    /**
     * 加载 Extension、Skill 和 Prompt Template，返回 Pi 的 SettingsManager 和 ResourceLoader。
     * Extension 加载失败时抛出 InvalidInputError。
     */
    private async loadResources(
        workspaceDir: string | null,
        options: PiResources,
        ...executionExtensions: ExtensionFactory[]
    ) {
        const settingsManager = SettingsManager.inMemory({
            compaction: { enabled: true },
            retry: { enabled: true, maxRetries: 2, baseDelayMs: 500 }
        })

        const resourceLoader = new DefaultResourceLoader({
            cwd: workspaceDir ?? this.options.agentDir,
            agentDir: this.options.agentDir,
            settingsManager,
            // 禁止自动发现 Extension，避免查询命令或启动会话时执行工作区中的未授权代码。
            noExtensions: true,
            additionalExtensionPaths: options.extensionPaths,
            noSkills: true,
            // 显式指定 Prompt Template 的搜索顺序，优先使用工作区模板，云端跳过用户目录。
            noPromptTemplates: true,
            additionalPromptTemplatePaths: [
                ...(workspaceDir ? [join(workspaceDir, '.pi', 'prompts')] : []),
                ...(this.options.promptsDir ? [this.options.promptsDir] : []),
                ...options.promptPaths
            ],
            noThemes: true,
            extensionFactories: [
                ...createMcpExtensions(options.mcpServers),
                ...BUILTIN_EXTENSIONS.map(({ factory }) => factory),
                ...(this.options.extensions ?? []),
                ...executionExtensions
            ],
            skillsOverride: () => options.skills
        })
        await resourceLoader.reload()
        const { errors } = resourceLoader.getExtensions()
        if (errors.length) {
            const details = errors.map(({ path, error }) => `${path}: ${error}`).join('; ')
            throw new InvalidInputError(`插件加载失败：${details}`, 'plugin_load_failed')
        }
        return { settingsManager, resourceLoader }
    }

    public async createSessionForExecution(options: CreateSessionExecutionOptions): Promise<PiSession> {
        const { modelRuntime, model } = await this.models.resolveSessionModel(
            options.modelRef,
            options.endpoint
        )

        let session: PiSession | undefined
        const execution: ExtensionFactory = pi => {
            const { takeInitialMessage } = options
            if (takeInitialMessage) {
                // context 是请求副本。插件可能在问题后追加自定义消息，不能假设末条就是用户输入。
                pi.on('context', ({ messages }) => {
                    const index = messages.findLastIndex(m => m.role === 'user' || m.role === 'assistant')
                    const user = messages[index]
                    if (user?.role !== 'user') return
                    const content = takeInitialMessage()
                    if (!content) return
                    messages.splice(index, 0, { role: 'user', content, timestamp: user.timestamp })
                    return { messages }
                })
            }
            // Pi 完成工具调用、重试和原生队列后才请求下一条待发消息。
            pi.on('agent_before_settle', async event => {
                if (event.outcome === 'completed' && !event.continue && !event.context.pendingMessages.length) {
                    await session?.queue.deliverNext()
                }
            })
        }
        const { settingsManager, resourceLoader } = await this.loadResources(options.workspaceDir, options, execution)
        const { extensions } = resourceLoader.getExtensions()
        // 续聊时 Pi 会恢复历史中的工具移除记录，需要显式加回本轮启用且默认可见的 Plugin 工具。
        const toolModifiers = extensions
            .filter(extension => options.extensionPaths.includes(extension.path))
            .flatMap(extension => [...extension.tools.values()])
            .filter(({ definition }) => definition.defaultActive !== false &&
                ['direct', 'model-only'].includes(definition.exposure ?? 'direct'))
            .map(({ definition }) => `+${definition.name}`)

        const history = decodeSessionEntries(options.history?.entries ?? [])
        const manager = SessionManager.inMemory(
            options.workspaceDir,
            { id: options.sessionId },
            options.history && [JSON.parse(options.history.header), ...history.entries]
        )
        // 每轮由 AgentSessionRuntime 管理 Extension 生命周期。只释放 AgentSession 不会触发 session_shutdown。
        const runtime = await createAgentSessionRuntime(
            async ({ cwd, agentDir, sessionManager, sessionStartEvent }) => {
                // 复用本轮选定的模型快照，避免 createAgentSessionServices 自动刷新并重读磁盘配置。
                const services = {
                    cwd,
                    agentDir,
                    modelRuntime,
                    settingsManager,
                    resourceLoader,
                    diagnostics: []
                }
                const result = await createAgentSessionFromServices({
                    services,
                    sessionManager,
                    sessionStartEvent,
                    model,
                    tools: toolModifiers.length ? toolModifiers : undefined,
                    thinkingLevel: options.history ? undefined : (options.thinkingLevel ?? undefined),
                    customTools: createSessionBuiltinTools(options.gate, options.sessionId)
                })
                return { ...result, services, diagnostics: services.diagnostics }
            },
            { cwd: options.workspaceDir, agentDir: this.options.agentDir, sessionManager: manager }
        )

        try {
            if (options.history && options.thinkingLevel !== null) {
                runtime.session.setThinkingLevel(options.thinkingLevel)
            }
            await runtime.session.bindExtensions({
                onError: ({ extensionPath, event, error }) => {
                    throw new InvalidInputError(
                        `插件执行失败：${extensionPath} (${event}): ${error}`,
                        'plugin_execution_failed'
                    )
                }
            })
            session = new PiSession(
                options.sessionId,
                runtime,
                options.store,
                history
            )
            return session
        } catch (error) {
            await runtime.dispose()
            throw error
        }
    }
}
