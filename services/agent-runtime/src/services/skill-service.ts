import { join, resolve } from 'node:path'
import type { RuntimeMode, SkillInfo } from '@tewio/protocol'
import { BUILTIN_SKILL_NAMES, resolveBuiltinSkillsDir } from '../extensions/skills/index.ts'
import { scanSkills, type DiscoveredSkill, type SkillSource } from '../storage/skill-scanner.ts'
import type { SettingsService } from './settings-service.ts'

export interface SkillServiceOptions {
    mode: RuntimeMode
    /** 全局技能目录（~/.tewio/skills）。 */
    globalSkillsDir: string
    settings: SettingsService
}

/**
 * 技能发现：按 `workspace (<workspace>/.agents/skills)` > `global (~/.tewio/skills)` >
 * `configured` > `builtin` 的优先级合并并按名称去重。
 * Pi 资源加载器与 `GET /skills` 共用本服务，保证 Agent 实际技能与 UI 展示一致。
 */
export class SkillService {
    private readonly mode: RuntimeMode
    private readonly globalSkillsDir: string
    private readonly settings: SettingsService
    private readonly builtinSkillsDir = resolveBuiltinSkillsDir()

    constructor(options: SkillServiceOptions) {
        this.mode = options.mode
        this.globalSkillsDir = options.globalSkillsDir
        this.settings = options.settings
    }

    /** 带正文的完整发现结果（供 Pi 会话注入）。 */
    public discover(options: {
        workspaceDir?: string | null
        configuredSkills?: readonly string[]
    }): DiscoveredSkill[] {
        const sources: SkillSource[] = []
        if (options.workspaceDir) {
            sources.push({
                dir: join(options.workspaceDir, '.agents', 'skills'),
                source: 'workspace'
            })
        }
        sources.push({ dir: this.globalSkillsDir, source: 'global' })
        for (const raw of options.configuredSkills ?? []) {
            const dir = raw.endsWith('SKILL.md') ? resolve(raw, '..') : resolve(raw)
            sources.push({ dir, source: 'configured' })
        }
        for (const name of BUILTIN_SKILL_NAMES) {
            sources.push({
                dir: join(this.builtinSkillsDir, name),
                source: 'builtin',
                required: true
            })
        }
        return scanSkills(sources)
    }

    /** 对外技能列表：本地模式额外包含 settings.json 中配置的技能路径。 */
    public list(workspaceDir: string | null): SkillInfo[] {
        const configuredSkills = this.mode === 'local' ? this.settings.read().skills : []
        return this.discover({ workspaceDir, configuredSkills }).map(
            ({ name, description, path, source }) => ({ name, description, path, source })
        )
    }
}
