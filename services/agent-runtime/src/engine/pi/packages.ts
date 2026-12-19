import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
    DefaultPackageManager,
    DefaultResourceLoader,
    loadSkills,
    SettingsManager
} from '@earendil-works/pi-coding-agent'
import type { InstalledPlugin, PluginInstall } from '@tewio/protocol'
import { z } from 'zod'
import { InvalidInputError } from '../../shared/errors.ts'

const npmSpec =
    /^(?:pi\s+install\s+npm:|npm:)?((?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*)(@\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)?$/
const metadata = z.object({
    name: z.string().min(1).optional(),
    description: z.string().optional(),
    version: z.string().optional(),
    pi: z
        .object({
            extensions: z.array(z.string()).optional(),
            skills: z.array(z.string()).optional(),
            prompts: z.array(z.string()).optional()
        })
        .optional()
})

/**
 * 将包名、npm 来源串或 Pi 安装命令解析为统一的 npm 来源，或校验本地 Plugin 的绝对路径。
 * 只解析文本，不执行命令或检查文件，以便源文件丢失后仍能识别并移除 Plugin。
 */
export function pluginSource({ kind, source }: PluginInstall) {
    if (kind === 'npm') {
        const match = npmSpec.exec(source)
        if (!match) throw new InvalidInputError('请输入 npm 包名、精确版本或 pi install npm:包名')
        return { kind, source: `npm:${match[1]}${match[2] ?? ''}`, name: match[1] }
    }
    if (!isAbsolute(source)) throw new InvalidInputError('请选择本地插件文件或目录')
    return { kind, source, name: basename(source) }
}

export type PluginSource = ReturnType<typeof pluginSource>

/** 记录已启用的 Plugin 资源路径，供 Skill 查询、Slash 命令查询和会话启动使用。 */
export interface PluginResources {
    extensions: string[]
    skills: string[]
    prompts: string[]
}

/**
 * 通过 Pi SDK 安装和卸载 npm 包，并从 npm 包、本地目录或单文件中发现 Extension、Skill 和 Prompt Template。
 * npm 包安装在 Tewio 的数据目录下，使用内存设置与 Pi CLI 的包配置隔离。
 */
export class PiPackages {
    private readonly manager: DefaultPackageManager
    private readonly cacheLoader: DefaultResourceLoader

    constructor(private readonly home: string) {
        const options = {
            agentDir: home,
            cwd: home,
            settingsManager: SettingsManager.inMemory()
        }
        this.manager = new DefaultPackageManager({ ...options, commandOutput: 'capture' })
        // Pi 1.10 的模块缓存跨会话且仅按入口路径命中。复用不加载 Plugin 的 DefaultResourceLoader，
        // 让 SDK 在移除和同路径重装之间清理缓存，避免在管理请求里执行 ExtensionFactory。
        this.cacheLoader = new DefaultResourceLoader({
            ...options,
            noExtensions: true,
            noSkills: true,
            noThemes: true,
            noPromptTemplates: true,
            noContextFiles: true
        })
    }

    /** 解析待添加的 Plugin 来源，将本地路径和指向同一文件的符号链接统一为真实路径。 */
    resolve(input: PluginInstall): PluginSource {
        const location = pluginSource(input)
        if (location.kind === 'local') {
            if (!existsSync(location.source))
                throw new InvalidInputError(`插件不存在：${location.source}`)
            return pluginSource({ kind: 'local', source: realpathSync(location.source) })
        }
        return location
    }

    /** 刷新 Pi 的 Extension 模块缓存，并对 npm 来源执行安装或卸载。本地来源只刷新缓存。 */
    async change(action: 'install' | 'remove', location: PluginSource) {
        await this.cacheLoader.reload()
        if (location.kind !== 'npm') return
        try {
            await this.manager[action](location.source)
        } catch (cause) {
            const missing = (cause as NodeJS.ErrnoException).code === 'ENOENT'
            const detail = missing ? '未找到 npm，请检查 Node.js 安装与 PATH' : String(cause)
            throw new InvalidInputError(
                `${action === 'install' ? '安装' : '卸载'} ${location.name} 失败：${detail}`,
                'npm_failed',
                { cause }
            )
        }
    }

    /**
     * 返回单个 Plugin 的元数据及其 Extension、Skill 和 Prompt Template 清单，标明各项的启用状态。
     * 只检查磁盘上的资源，不执行 ExtensionFactory。清单无效或找不到可用资源时抛出异常。
     */
    async inspect(location: PluginSource, disabled: readonly string[]) {
        const { kind, name, source } = location
        // 仅解析 Tewio 中已安装的绝对路径；传入 npm: 会触发 Pi 的缺包安装和全局查找。
        const path = kind === 'npm' ? join(this.home, 'npm', 'node_modules', name) : source
        const stat = statSync(path, { throwIfNoEntry: false })
        if (!stat) throw new InvalidInputError(`找不到插件：${path}`)
        const directory = stat.isDirectory()
        const root = directory ? path : dirname(path)
        if (!directory && (!stat.isFile() || !/\.(ts|js)$/.test(path))) {
            throw new InvalidInputError(`仅支持 .ts、.js 或 Pi 插件目录：${path}`)
        }
        const manifest = join(root, 'package.json')
        let info: z.infer<typeof metadata> = {}
        if (directory && (kind === 'npm' || existsSync(manifest))) {
            try {
                info = metadata.parse(JSON.parse(readFileSync(manifest, 'utf8')))
            } catch (cause) {
                throw new InvalidInputError(
                    `无法读取插件清单 ${manifest}：${cause}`,
                    'invalid_manifest',
                    { cause }
                )
            }
            // Pi 会略过不存在的显式入口；不能把部分缺失的包报告为完整安装。
            for (const entry of [
                ...(info.pi?.extensions ?? []),
                ...(info.pi?.skills ?? []),
                ...(info.pi?.prompts ?? [])
            ]) {
                if (/^[!+-]|[?*]/.test(entry)) continue
                const file = resolve(root, entry)
                if (!existsSync(file)) throw new InvalidInputError(`找不到插件资源：${file}`)
            }
        }
        const resolved = await this.manager.resolveExtensionSources([path])
        const resources: (InstalledPlugin['resources'][number] & { path: string })[] = []
        const add = (kind: InstalledPlugin['resources'][number]['kind'], file: string, label: string) => {
            // 显示名可能重复或变更，停用配置按资源类型和包内相对路径匹配。
            const id = `${kind}:${relative(root, file).split(sep).join('/')}`
            resources.push({ id, kind, name: label, enabled: !disabled.includes(id), path: file })
        }
        for (const entry of resolved.extensions) {
            let file = entry.path
            if (directory && file === root) {
                if (kind === 'npm') continue
                const index = ['index.ts', 'index.js'].find((item) => existsSync(join(root, item)))
                if (!index) continue
                file = join(root, index)
            }
            const stem = basename(file, extname(file))
            add('extension', file, stem === 'index' ? basename(dirname(file)) : stem)
        }
        // 分入口解析，避免 Pi 提前合并不同入口的同名 Skill。工作区实际使用哪一项由 SkillService 决定。
        for (const entry of resolved.skills) {
            const result = loadSkills({
                cwd: root,
                agentDir: this.home,
                skillPaths: [entry.path],
                includeDefaults: false
            })
            if (!result.skills.length) {
                throw new InvalidInputError(
                    `无效技能 ${entry.path}：${result.diagnostics.map((item) => item.message).join('; ')}`
                )
            }
            for (const skill of result.skills) add('skill', skill.filePath, skill.name)
        }
        for (const { path } of resolved.prompts) {
            add('prompt', path, basename(path, '.md'))
        }
        if (!resources.length) throw new InvalidInputError(`${path} 未发现 Pi 扩展、技能或提示词模板`)
        return {
            kind,
            source,
            name: info.name ?? name,
            version: info.version,
            description: info.description,
            resources
        }
    }
}
