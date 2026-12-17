import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'
import type { RuntimeMode } from '@tewio/protocol'
import { InteractionGate } from './engine/interaction-gate.ts'
import { PiHost } from './engine/pi-host.ts'
import { PiPackages } from './engine/pi-packages.ts'
import type { RuntimeServices } from './services/index.ts'
import { ProviderService } from './services/provider-service.ts'
import { SessionService } from './services/session-service.ts'
import { SettingsService } from './services/settings-service.ts'
import { SkillService } from './services/skill-service.ts'
import { PluginService } from './services/plugin-service.ts'
import { SerialLock } from './shared/async.ts'
import { resolveTewioHome, tewioPaths } from './storage/paths.ts'
import { SettingsStore } from './storage/settings-store.ts'
import { PluginStore } from './storage/plugin-store.ts'
import { TewioSqliteDb } from './storage/sqlite-db.ts'
import { ModelsStore } from './storage/models-store.ts'
import { SqliteSessionStore } from './storage/sqlite-session-store.ts'

export interface RuntimeOptions {
    mode: RuntimeMode
    /** Tewio 数据目录；未传时默认 ~/.tewio。 */
    tewioHome?: string
    /** 覆盖 SQLite 路径（默认 `<tewioHome>/tewio.db`，可传 `:memory:`）。 */
    databaseFile?: string
    /** 随 Runtime 启动配置传入的额外 ExtensionFactory。 */
    extensions?: readonly ExtensionFactory[]
}

export interface Runtime {
    readonly services: RuntimeServices
    start(): Promise<void>
    shutdown(): Promise<void>
}

/**
 * 组装根：解析路径、创建 SQLite / JSON 存储、Pi 宿主与服务并完成依赖接线。
 */
export function createRuntime(options: RuntimeOptions): Runtime {
    const { mode } = options
    const paths = tewioPaths(resolveTewioHome(options.tewioHome))
    const lock = new SerialLock()

    const sqlite = new TewioSqliteDb(options.databaseFile ?? paths.databaseFile)
    const sessionStore = new SqliteSessionStore(sqlite)
    const providerConfigStore = new ModelsStore(paths)

    const host = new PiHost({
        agentDir: paths.home,
        promptsDir: mode === 'local' ? paths.promptsDir : null,
        extensions: options.extensions
    })
    const settings = new SettingsService(mode, new SettingsStore(paths.settingsFile), lock, (ref) =>
        host.providers.some(
            (provider) =>
                provider.id === ref.provider_id &&
                provider.connected &&
                provider.models.some((model) => model.id === ref.model_id)
        )
    )
    // 云端不创建 PluginService，避免查询 Skill 和 Slash 命令或启动会话时加载宿主机的用户 Plugin。
    const plugins: PluginService | null =
        mode === 'local'
            ? new PluginService(
                  new PluginStore(paths.pluginsFile),
                  new PiPackages(paths.home),
                  () => sessions.hasActiveRuns
              )
            : null
    const enabledPlugins = async () =>
        plugins ? plugins.enabledResources() : { extensions: [], skills: [], prompts: [] }
    const skills = new SkillService({
        mode,
        globalSkillsDir: paths.skillsDir,
        settings,
        enabledPlugins
    })
    const interactionGate = new InteractionGate()

    const providers = new ProviderService({
        host,
        store: providerConfigStore,
        settings,
        lock
    })
    const sessions = new SessionService({
        mode,
        host,
        sessionStore,
        interactionGate,
        settings,
        enabledPlugins,
        skills
    })

    return {
        services: { mode, sessions, providers, settings, skills, plugins },
        async start() {
            if (mode === 'local') await providers.reload()
            else (await host.prepare({ config: { providers: {} }, auth: {} }, null)).publish()
        },
        async shutdown() {
            await sessions.shutdown()
            await lock.run(() => host.close())
            sqlite.close()
        }
    }
}
