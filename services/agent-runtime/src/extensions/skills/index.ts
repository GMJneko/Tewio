import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 运行时随包内置技能目录注册表：
 * 新增 `skills/<name>/SKILL.md` 后将目录名加入此数组即可。
 *
 * `SkillService`（运行时加载与 `GET /skills`）与 `build` 脚本均以本数组为准：
 * - 运行时加载与 `GET /skills` 自动同步，且优先级低于 workspace / `~/.tewio/skills/`；
 * - 打包时复制此数组中声明的 Skill 目录到 `dist/skills/`（未启用的示例不会自动打包）。
 */
export const BUILTIN_SKILL_NAMES: readonly string[] = [
    // 'custom-skill',
]

/**
 * 解析内置 Skill 目录：
 * - 打包态（`dist/main.js` 或 Electron `<app>/resources/runtime/main.js`）：命中相邻的 `skills/` 目录；
 * - 开发态（`tsx` / `vitest` 直接加载 `src/extensions/skills/index.ts`）：命中当前 `src/extensions/skills/` 目录。
 */
export function resolveBuiltinSkillsDir(): string {
    const currentDir = dirname(fileURLToPath(import.meta.url))
    const adjacentSkillsDir = join(currentDir, 'skills')
    return existsSync(adjacentSkillsDir) ? adjacentSkillsDir : currentDir
}
