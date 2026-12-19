import type { ProviderService } from './provider-service.ts'
import type { SessionService } from './session/session-service.ts'
import type { SettingsService } from './settings-service.ts'
import type { SkillService } from './skill-service.ts'
import type { McpService } from './mcp-service.ts'
import type { PluginService } from './plugin-service.ts'

export interface LocalServices {
    readonly providers: ProviderService
    readonly settings: SettingsService
    readonly mcp: McpService
    readonly plugins: PluginService
}

/** 传输层只挂载已组装的用例，云端不持有用户配置和插件管理服务。 */
export interface RuntimeServices {
    readonly sessions: SessionService
    readonly skills: SkillService
    readonly local: LocalServices | null
}
