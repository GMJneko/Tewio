import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/** ~/.tewio 下 runtime 使用的全部文件路径（由组装根解析一次后注入各存储）。 */
export interface TewioPaths {
    readonly home: string
    /** Tewio 专属本地偏好（默认模型、Skill 路径）。 */
    readonly settingsFile: string
    readonly pluginsFile: string
    readonly mcpFile: string
    readonly modelsFile: string
    readonly authFile: string
    readonly databaseFile: string
    /** 全局 Skill 目录。 */
    readonly skillsDir: string
    /** 本地模式下的全局 Prompt Template 目录。 */
    readonly promptsDir: string
}

/** 解析 Tewio 数据根目录路径：显式传入时取其绝对路径，否则默认为 `~/.tewio`。 */
export function resolveTewioHome(explicit?: string): string {
    return explicit ? resolve(explicit) : join(homedir(), '.tewio')
}

export function tewioPaths(home: string): TewioPaths {
    return {
        home,
        settingsFile: join(home, 'settings.json'),
        pluginsFile: join(home, 'plugins.json'),
        mcpFile: join(home, 'mcp.json'),
        modelsFile: join(home, 'models.json'),
        authFile: join(home, 'auth.json'),
        databaseFile: join(home, 'tewio.db'),
        skillsDir: join(home, 'skills'),
        promptsDir: join(home, 'prompts')
    }
}
