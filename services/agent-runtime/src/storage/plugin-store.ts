import { PluginSelectionSchema } from '@tewio/protocol'
import { z } from 'zod'
import { readJsonFile, writeJsonFileAtomic } from './json-file.ts'

const PluginConfig = PluginSelectionSchema.extend({ source: z.string().min(1) })
export type StoredPlugin = z.infer<typeof PluginConfig>

/**
 * 读写 Tewio 的全局 Plugin 配置（~/.tewio/plugins.json）。
 * 文件按安装顺序记录每个 Plugin 的来源和已停用的资源 ID，各工作区共用这份配置。
 * 名称、版本和资源清单由 PiPackages 从 Plugin 目录或文件中读取。
 */
export class PluginStore {
    constructor(private readonly path: string) {}

    /** 读取并校验 Plugin 配置。文件不存在时返回空列表，格式错误时抛出异常。 */
    load(): StoredPlugin[] {
        const raw = readJsonFile(this.path)
        return raw === undefined ? [] : z.array(PluginConfig).parse(raw)
    }

    /** 用用户安装的完整 Plugin 列表原子替换配置文件。 */
    save(plugins: StoredPlugin[]): void {
        writeJsonFileAtomic(this.path, plugins)
    }
}
