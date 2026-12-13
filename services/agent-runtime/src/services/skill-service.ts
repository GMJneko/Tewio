import { statSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { loadSkills } from '@earendil-works/pi-coding-agent'
import type { RuntimeMode, SkillInfo } from '@tewio/protocol'
import { BUILTIN_SKILL_NAMES, resolveBuiltinSkillsDir } from '../extensions/skills'
import type { SettingsService } from './settings-service.ts'
import type { PluginResources } from '../engine/pi-packages.ts'

export interface SkillServiceOptions {
    mode: RuntimeMode
    /** 全局 Skill 目录（~/.tewio/skills）。 */
    globalSkillsDir: string
    settings: SettingsService
    enabledPlugins: () => Promise<PluginResources>
}

/**
 * 发现 Skill，按 `workspace (<workspace>/.agents/skills)` > `global (~/.tewio/skills)` >
 * `configured` > `package` > `builtin` 的优先级合并并按名称去重。
 * 会话启动和 `GET /skills` 共用同一套规则，保证默认注入 Agent 的 Skill 与 UI 展示一致。
 */
export class SkillService {
    private readonly mode: RuntimeMode
    private readonly globalSkillsDir: string
    private readonly settings: SettingsService
    private readonly enabledPlugins: () => Promise<PluginResources>
    private readonly builtinSkillsDir = resolveBuiltinSkillsDir()

    constructor(options: SkillServiceOptions) {
        this.mode = options.mode
        this.globalSkillsDir = options.globalSkillsDir
        this.settings = options.settings
        this.enabledPlugins = options.enabledPlugins
    }

    public discover(options: {
        workspaceDir?: string | null
        configuredSkills?: readonly string[]
        packageSkills: readonly string[]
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
        for (const path of options.packageSkills) sources.push({ path, source: 'package' })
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

    /** GET /skills 返回默认会话合并去重后的可用 Skill。GET /plugins 仍列出被同名 Skill 覆盖的资源。 */
    public async list(workspaceDir: string | null): Promise<SkillInfo[]> {
        const configuredSkills = this.mode === 'local' ? this.settings.read().skills : []
        const { skills: packageSkills } = await this.enabledPlugins()
        const { result, sources } = this.discover({ workspaceDir, configuredSkills, packageSkills })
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
