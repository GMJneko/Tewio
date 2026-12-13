import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'
import type { PluginCatalog } from '@tewio/protocol'

/**
 * 注册 Tewio 内置的 Pi 插件。插件页读取每项的标识、名称和描述，PiHost 通过对应的工厂创建扩展。
 */
export const BUILTIN_EXTENSIONS: readonly (PluginCatalog['builtin'][number] & {
    factory: ExtensionFactory
})[] = []
