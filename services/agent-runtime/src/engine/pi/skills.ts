import { statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { loadSkills } from '@earendil-works/pi-coding-agent'
import type { SkillInfo } from '@tewio/protocol'
import { BUILTIN_SKILL_NAMES, resolveBuiltinSkillsDir } from '../../extensions/skills/index.ts'

/** 按工作区、全局、配置、插件包、内置的顺序调用 Pi 发现技能，保留来源供目录查询。 */
export function discoverSkills(options: {
    globalSkillsDir: string
    workspaceDir: string | null
    configuredSkills: readonly string[]
    packageSkills: readonly string[]
}) {
    const sources: { path: string; source: SkillInfo['source'] }[] = []
    if (options.workspaceDir) {
        sources.push({
            path: resolve(options.workspaceDir, '.agents', 'skills'),
            source: 'workspace'
        })
    }
    sources.push({ path: options.globalSkillsDir, source: 'global' })
    for (const raw of options.configuredSkills) {
        sources.push({ path: resolve(raw), source: 'configured' })
    }
    for (const path of options.packageSkills) sources.push({ path, source: 'package' })
    const builtinSkillsDir = resolveBuiltinSkillsDir()
    for (const name of BUILTIN_SKILL_NAMES) {
        const path = join(builtinSkillsDir, name, 'SKILL.md')
        if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
            throw new Error(`Built-in skill not found at ${path}`)
        }
        sources.push({ path, source: 'builtin' })
    }
    const result = loadSkills({
        cwd: options.workspaceDir ?? process.cwd(),
        agentDir: dirname(options.globalSkillsDir),
        skillPaths: sources.map(({ path }) => path),
        includeDefaults: false
    })
    return { result, sources }
}
