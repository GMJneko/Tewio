import { createHash } from 'node:crypto'
import {
    InstalledPluginSchema,
    PluginInstallSchema,
    PluginSelectionSchema,
    type PluginCatalog
} from '@tewio/protocol'
import {
    pluginSource,
    type PiPackages,
    type PluginResources,
    type PluginSource
} from '../engine/pi/packages.ts'
import { BUILTIN_EXTENSIONS } from '../extensions/plugins/index.ts'
import { SerialLock } from '../shared/async.ts'
import { InvalidInputError, NotFoundError, StateConflictError } from '../shared/errors.ts'
import type { PluginStore } from '../storage/plugin-store.ts'

/** 生成用于去重和管理操作的 Plugin ID。npm 按包名区分，本地 Plugin 按真实路径区分。 */
function pluginId({ kind, name, source }: PluginSource): string {
    return createHash('sha256').update(kind === 'npm' ? `npm:${name}` : source).digest('hex')
}

function identify(source: string) {
    const location = pluginSource({ kind: source.startsWith('npm:') ? 'npm' : 'local', source })
    return { ...location, id: pluginId(location) }
}

/**
 * 管理本地 Pi Plugin 的安装和移除，支持单独启停包内的 Extension、Skill 和 Prompt Template。
 * 为 PluginsPage 提供完整目录，为 SkillService 和 SessionService 提供已启用的资源路径。
 */
export class PluginService {
    // 读取清单也要排队，避免在 npm 已改写依赖、plugins.json 尚未提交时读到不一致的资源。
    private readonly lock = new SerialLock()

    constructor(
        private readonly store: PluginStore,
        private readonly packages: PiPackages,
        private readonly hasActiveExecutions: () => boolean
    ) {}

    /** 列出内置和用户安装的 Plugin，包含每个用户安装包的资源清单、启停状态或读取错误。 */
    list(): Promise<PluginCatalog> {
        return this.lock.run(async () => {
            const installed = await Promise.all(
                this.store.load().map(async ({ source, disabled }) => {
                    const location = identify(source)
                    try {
                        const plugin = await this.packages.inspect(location, disabled)
                        return InstalledPluginSchema.parse({ id: location.id, ...plugin })
                    } catch (error) {
                        // 保留 Plugin ID 和错误信息，让用户在源文件丢失后仍能从管理页移除该项。
                        return { ...location, resources: [], error: String(error) }
                    }
                })
            )
            const builtin = BUILTIN_EXTENSIONS.map(({ id, name, description }) => ({
                id,
                name,
                description
            }))
            return { builtin, installed }
        })
    }

    /** 按 Plugin 安装顺序返回已启用的 Extension、Skill 和 Prompt Template 路径。任一 Plugin 解析失败时抛错。 */
    enabledResources(): Promise<PluginResources> {
        return this.lock.run(async () => {
            const extensions: string[] = []
            const skills: string[] = []
            const prompts: string[] = []
            for (const { source, disabled } of this.store.load()) {
                const plugin = await this.packages.inspect(identify(source), disabled)
                for (const item of plugin.resources) {
                    if (!item.enabled) continue
                    if (item.kind === 'extension') extensions.push(item.path)
                    else if (item.kind === 'skill') skills.push(item.path)
                    else prompts.push(item.path)
                }
            }
            return { extensions, skills, prompts }
        })
    }

    /** 安装 npm 包或登记本地 Plugin，默认启用全部资源，返回 Plugin ID。 */
    install(input: unknown) {
        return this.lock.run(async () => {
            const location = this.packages.resolve(PluginInstallSchema.parse(input))
            const id = pluginId(location)
            const plugins = this.store.load()
            if (plugins.some(({ source }) => identify(source).id === id)) {
                throw new StateConflictError(`插件已添加：${location.name}`)
            }
            this.assertCanChangeFiles(location)
            await this.packages.change('install', location)
            // 发现有效资源后才能发布配置。检查或写入失败时撤销 npm 安装，不删除本地源文件。
            try {
                await this.packages.inspect(location, [])
                this.store.save([...plugins, { source: location.source, disabled: [] }])
                return { id }
            } catch (error) {
                try {
                    await this.packages.change('remove', location)
                } catch (cleanup) {
                    throw new Error(`${error}；清理 ${location.name} 失败：${cleanup}`, {
                        cause: error
                    })
                }
                throw error
            }
        })
    }

    /** 校验并替换指定 Plugin 的停用列表，未列出的资源全部启用。 */
    update(id: string, input: unknown) {
        return this.lock.run(async () => {
            const { disabled } = PluginSelectionSchema.parse(input)
            const { plugins, current, location } = this.find(id)
            const { resources } = await this.packages.inspect(location, current.disabled)
            const known = new Set(resources.map((item) => item.id))
            if (disabled.some((key) => !known.has(key)))
                throw new InvalidInputError('插件资源不存在，请刷新')
            current.disabled = [...new Set(disabled)]
            this.store.save(plugins)
        })
    }

    /** 移除用户安装的 Plugin 及其启停配置。npm 包会卸载，本地 Plugin 保留源文件。 */
    remove(id: string) {
        return this.lock.run(async () => {
            const { plugins, current, location } = this.find(id)
            this.assertCanChangeFiles(location)
            await this.packages.change('remove', location)
            this.store.save(plugins.filter((item) => item !== current))
        })
    }

    private find(id: string) {
        const plugins = this.store.load()
        const current = plugins.find((item) => identify(item.source).id === id)
        if (!current) throw new NotFoundError('未找到用户插件')
        return { plugins, current, location: identify(current.source) }
    }

    private assertCanChangeFiles(location: PluginSource) {
        // 运行中的 Extension 可能按需导入依赖。启停只改下一轮的配置，npm 操作却会改写共享依赖树。
        if (location.kind === 'npm' && this.hasActiveExecutions()) {
            throw new StateConflictError('会话运行中，请等待结束后再安装或移除 npm 插件')
        }
    }
}
