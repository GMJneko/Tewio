import type { RuntimeMode } from '@tewio/protocol'
import type { ProviderService } from './provider-service.ts'
import type { SessionService } from './session-service.ts'
import type { SettingsService } from './settings-service.ts'
import type { SkillService } from './skill-service.ts'
import type { PluginService } from './plugin-service.ts'

/** 对传输层暴露的全部用例服务。 */
export interface RuntimeServices {
    readonly mode: RuntimeMode
    readonly sessions: SessionService
    readonly providers: ProviderService
    readonly settings: SettingsService
    readonly skills: SkillService
    readonly plugins: PluginService | null
}
