import { statSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { loadSkills } from '@earendil-works/pi-coding-agent'
import type { RuntimeMode, SkillInfo } from '@tewio/protocol'
import { BUILTIN_SKILL_NAMES, resolveBuiltinSkillsDir } from '../extensions/skills/index.ts'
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

    public discover(options: {
        workspaceDir?: string | null
        configuredSkills?: readonly string[]
    }) {
        const sources: { path: string; source: SkillInfo['source'] }[] = []
        if (options.workspaceDir) {
            sources.push({
                path: resolve(options.workspaceDir, '.agents', 'skills'),
                source: 'workspace'
            })
        }
        sources.push({ path: this.globalSkillsDir, source: 'global' })
        for (const raw of options.configuredSkills ?? []) {
            sources.push({ path: resolve(raw), source: 'configured' })
        }
        for (const name of BUILTIN_SKILL_NAMES) {
            const path = join(this.builtinSkillsDir, name, 'SKILL.md')
            if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
                throw new Error(`Built-in skill not found at ${path}`)
            }
            sources.push({ path, source: 'builtin' })
        }
        const result = loadSkills({
            cwd: options.workspaceDir ?? process.cwd(),
            agentDir: dirname(this.globalSkillsDir),
            skillPaths: sources.map(({ path }) => path),
            includeDefaults: false
        })
        return { result, sources }
    }

    /** 对外技能列表：本地模式额外包含 settings.json 中配置的技能路径。 */
    public list(workspaceDir: string | null): SkillInfo[] {
        const configuredSkills = this.mode === 'local' ? this.settings.read().skills : []
        const { result, sources } = this.discover({ workspaceDir, configuredSkills })
        return result.skills
            .map(({ name, description, baseDir, filePath }) => {
                const { source } = sources.find(
                    ({ path }) => filePath === path || filePath.startsWith(join(path, sep))
                )!
                return { name, description, path: baseDir, source }
            })
            .sort((left, right) => left.name.localeCompare(right.name))
    }
}
