import { PiSession } from './pi-session.ts'
import { decodeSessionEntries } from './pi-message-mapper.ts'
import type { InteractionGate } from './interaction-gate.ts'
import type { SessionStore, StoredSessionEntries } from '../storage/session-store.ts'
import { createBuiltinExtensions, createSessionBuiltinTools } from '../extensions/index.ts'
import {
    createAgentSessionFromServices,
    createAgentSessionRuntime,
    DefaultResourceLoader,
    SessionManager,
    SettingsManager,
    type ExtensionFactory,
    type LoadSkillsResult
} from '@earendil-works/pi-coding-agent'
import type { ModelEndpointInput, ThinkingLevel } from '@tewio/protocol'
import type { ProviderCatalog } from '../storage/models-store.ts'
import { PiModels } from './pi-models.ts'

export interface PiHostOptions {
    agentDir: string
    extensions?: readonly ExtensionFactory[]
}

export interface CreateSessionRunOptions {
    sessionId: string
    workspaceDir: string
    gate: InteractionGate
    store: SessionStore
    history?: StoredSessionEntries
    modelRef: { providerId: string; modelId: string } | null
    endpoint: ModelEndpointInput | null
    thinkingLevel: ThinkingLevel | null
    skills: LoadSkillsResult
}

/** Pi 宿主：创建会话运行时，并发布准备完成的模型目录。 */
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

    public async createSessionForRun(options: CreateSessionRunOptions): Promise<PiSession> {
        const { modelRuntime, model } = await this.models.resolveSessionModel(
            options.modelRef,
            options.endpoint
        )

        const settingsManager = SettingsManager.inMemory({
            compaction: { enabled: true },
            retry: { enabled: true, maxRetries: 2, baseDelayMs: 500 }
        })

        const resourceLoader = new DefaultResourceLoader({
            cwd: options.workspaceDir,
            agentDir: this.options.agentDir,
            settingsManager,
            noExtensions: true,
            noSkills: true,
            noPromptTemplates: true,
            noThemes: true,
            extensionFactories: [...createBuiltinExtensions(), ...(this.options.extensions ?? [])],
            skillsOverride: () => options.skills
        })
        await resourceLoader.reload()

        const history = decodeSessionEntries(options.history?.entries ?? [])
        const manager = SessionManager.inMemory(
            options.workspaceDir,
            { id: options.sessionId },
            options.history && [JSON.parse(options.history.header), ...history.entries]
        )
        // 每轮由 AgentSessionRuntime 管理扩展生命周期。只释放 AgentSession 不会触发 session_shutdown。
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
            await runtime.session.bindExtensions({})
            return new PiSession(
                options.sessionId,
                runtime,
                options.store,
                history
            )
        } catch (error) {
            await runtime.dispose()
            throw error
        }
    }
}
