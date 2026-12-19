import { join, sep } from 'node:path'
import type { SkillInfo } from '@tewio/protocol'
import type { PluginResources } from '../engine/pi/packages.ts'
import { discoverSkills } from '../engine/pi/skills.ts'

interface SkillServiceOptions {
    globalSkillsDir: string
    configuredSkills: () => string[]
    enabledPlugins: () => Promise<PluginResources>
}

/** 为技能列表、命令查询和会话启动从同一份插件快照解析工作区资源。 */
export class SkillService {
    constructor(private readonly options: SkillServiceOptions) {}

    private async discover(
        workspaceDir: string | null,
        configuredSkills = this.options.configuredSkills()
    ) {
        const { extensions, skills: packageSkills, prompts } = await this.options.enabledPlugins()
        const { result, sources } = discoverSkills({
            workspaceDir,
            globalSkillsDir: this.options.globalSkillsDir,
            configuredSkills,
            packageSkills
        })
        return { result, sources, extensions, prompts }
    }

    /** 请求指定的技能路径只替换偏好中的配置，保留其他来源和优先级。 */
    async resources(workspaceDir: string | null, configuredSkills?: string[]) {
        const { result, extensions, prompts } = await this.discover(workspaceDir, configuredSkills)
        return { skills: result, extensionPaths: extensions, promptPaths: prompts }
    }

    async list(workspaceDir: string | null): Promise<SkillInfo[]> {
        const { result, sources } = await this.discover(workspaceDir)
        return result.skills
            .map(({ name, description, baseDir, filePath }) => {
                const origin = sources.find(
                    ({ path }) => filePath === path || filePath.startsWith(join(path, sep))
                )
                if (!origin) throw new Error(`Unknown skill source: ${filePath}`)
                return { name, description, path: baseDir, source: origin.source }
            })
            .sort((left, right) => left.name.localeCompare(right.name))
    }
}
