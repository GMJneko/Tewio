import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'
import type { RuntimeMode } from '@tewio/protocol'
import { PiHost } from './engine/pi/host.ts'
import { PiPackages } from './engine/pi/packages.ts'
import type { LocalServices, RuntimeServices } from './services/index.ts'
import { ProviderService } from './services/provider-service.ts'
import { SessionService } from './services/session/session-service.ts'
import { SettingsService } from './services/settings-service.ts'
import { SkillService } from './services/skill-service.ts'
import { McpService } from './services/mcp-service.ts'
import { McpStore } from './storage/mcp-store.ts'
import { PluginService } from './services/plugin-service.ts'
import { SerialLock } from './shared/async.ts'
import { resolveTewioHome, tewioPaths, type TewioPaths } from './storage/paths.ts'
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

/** 只在本地打开偏好、模型配置、MCP 和用户插件。 */
function createLocalServices(
    paths: TewioPaths,
    host: PiHost,
    lock: SerialLock,
    hasActiveExecutions: () => boolean
): LocalServices {
    const settings = new SettingsService(new SettingsStore(paths.settingsFile), lock, (ref) =>
        host.providers.some(
            (provider) =>
                provider.id === ref.provider_id &&
                provider.connected &&
                provider.models.some((model) => model.id === ref.model_id)
        )
    )
    return {
        settings,
        mcp: new McpService(new McpStore(paths.mcpFile)),
        providers: new ProviderService({ host, store: new ModelsStore(paths), settings, lock }),
        plugins: new PluginService(
            new PluginStore(paths.pluginsFile),
            new PiPackages(paths.home),
            hasActiveExecutions
        )
    }
}

/**
 * 组装根：解析路径、创建 SQLite / JSON 存储、Pi 宿主与服务并完成依赖接线。
 */
export function createRuntime(options: RuntimeOptions): Runtime {
    const { mode } = options
    const paths = tewioPaths(resolveTewioHome(options.tewioHome))
    const lock = new SerialLock()

    const sqlite = new TewioSqliteDb(options.databaseFile ?? paths.databaseFile)
    const ephemeral = new TewioSqliteDb(':memory:')
    const sessionStore = new SqliteSessionStore({ normal: sqlite, ephemeral })

    const host = new PiHost({
        agentDir: paths.home,
        promptsDir: mode === 'local' ? paths.promptsDir : null,
        extensions: options.extensions
    })
    const local =
        mode === 'local'
            ? createLocalServices(paths, host, lock, () => sessions.hasActiveExecutions)
            : null
    const readSettings = () => local?.settings.get() ?? { default_model: null, skills: [] }
    // 两种模式都使用当前 TEWIO_HOME 的全局 Skill。只有本地读取偏好和用户插件。
    const skills = new SkillService({
        globalSkillsDir: paths.skillsDir,
        configuredSkills: () => readSettings().skills,
        enabledPlugins: async () =>
            local ? local.plugins.enabledResources() : { extensions: [], skills: [], prompts: [] }
    })
    const sessions = new SessionService({
        mode,
        host,
        sessionStore,
        readSettings,
        skills,
        mcp: local?.mcp
    })

    return {
        services: { sessions, skills, local },
        async start() {
            if (local) await local.providers.reload()
            else (await host.prepare({ config: { providers: {} }, auth: {} }, null)).publish()
        },
        async shutdown() {
            await sessions.shutdown()
            await lock.run(() => host.close())
            ephemeral.close()
            sqlite.close()
        }
    }
}
