import { PiSession, restoreManager } from './pi-session.ts'
import type { InteractionGate } from './interaction-gate.ts'
import type { SessionStore, StoredSessionEntries } from '../storage/session-store.ts'
import { createBuiltinExtensions, createSessionBuiltinTools } from '../extensions/index.ts'
import {
    createAgentSession,
    DefaultResourceLoader,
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

        const manager = restoreManager(options.sessionId, options.workspaceDir, options.history)
        const { session } = await createAgentSession({
            cwd: options.workspaceDir,
            agentDir: this.options.agentDir,
            modelRuntime,
            model,
            thinkingLevel: options.history ? undefined : (options.thinkingLevel ?? undefined),
            sessionManager: manager,
            settingsManager,
            resourceLoader,
            customTools: createSessionBuiltinTools(options.gate, options.sessionId)
        })

        try {
            if (options.history && options.thinkingLevel !== null) {
                session.setThinkingLevel(options.thinkingLevel)
            }
            await session.bindExtensions({})
            return new PiSession(
                options.sessionId,
                session,
                manager,
                options.store,
                options.history
            )
        } catch (error) {
            session.dispose()
            throw error
        }
    }
}
