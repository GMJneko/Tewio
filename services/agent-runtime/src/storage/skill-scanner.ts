import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { SkillInfo } from '@tewio/protocol'

export interface DiscoveredSkill extends SkillInfo {
    filePath: string
    content: string
}

/** 一个待扫描的技能来源：目录本身是技能（含 SKILL.md），或其一级子目录是技能。 */
export interface SkillSource {
    dir: string
    source: SkillInfo['source']
    /** 为 true 时目录缺失或不含 SKILL.md 视为错误（用于随包内置技能）。 */
    required?: boolean
}

export function parseSkillFrontmatter(
    raw: string,
    fallbackName: string
): { name: string; description: string; body: string } {
    const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)
    if (!match) {
        return { name: fallbackName, description: '', body: raw.trim() }
    }
    let name = fallbackName
    let description = ''
    for (const line of match[1].split(/\r?\n/)) {
        const sep = line.indexOf(':')
        if (sep === -1) continue
        const key = line.slice(0, sep).trim().toLowerCase()
        const value = line
            .slice(sep + 1)
            .trim()
            .replace(/^["']|["']$/g, '')
        if (key === 'name' && value) name = value
        else if (key === 'description' && value) description = value
    }
    return { name, description, body: match[2].trim() }
}

function isDirectory(path: string): boolean {
    try {
        return statSync(path).isDirectory()
    } catch {
        return false
    }
}

/** 列出某来源下的全部 SKILL.md 文件路径。 */
function listSkillFiles(src: SkillSource): string[] {
    const dir = resolve(src.dir)
    const direct = join(dir, 'SKILL.md')
    if (existsSync(direct)) return [direct]
    if (src.required) {
        throw new Error(`Built-in skill not found at ${direct}`)
    }
    if (!isDirectory(dir)) return []
    return readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(dir, entry.name, 'SKILL.md'))
        .filter((file) => existsSync(file))
}

/**
 * 按给定顺序扫描技能来源，按技能目录与 `name` 去重（先出现者优先），结果按名称排序。
 * 只负责文件系统扫描与解析；来源的优先级由调用方（SkillService）决定。
 */
export function scanSkills(sources: readonly SkillSource[]): DiscoveredSkill[] {
    const seenDirs = new Set<string>()
    const seenNames = new Set<string>()
    const out: DiscoveredSkill[] = []

    for (const src of sources) {
        for (const skillFile of listSkillFiles(src)) {
            const baseDir = resolve(skillFile, '..')
            if (seenDirs.has(baseDir)) continue
            seenDirs.add(baseDir)

            const parsed = parseSkillFrontmatter(
                readFileSync(skillFile, 'utf-8'),
                basename(baseDir)
            )
            if (seenNames.has(parsed.name)) continue
            seenNames.add(parsed.name)

            out.push({
                name: parsed.name,
                description: parsed.description,
                path: baseDir,
                filePath: resolve(skillFile),
                source: src.source,
                content: parsed.body
            })
        }
    }

    return out.sort((a, b) => a.name.localeCompare(b.name))
}
