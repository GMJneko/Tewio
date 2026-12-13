import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'
import type { PluginCatalog } from '@tewio/protocol'

/**
 * 注册 Tewio 内置的 Pi Plugin。PluginsPage 展示名称和描述，PiHost 将对应的 ExtensionFactory 交给 Pi 加载。
 */
export const BUILTIN_EXTENSIONS: readonly (PluginCatalog['builtin'][number] & {
    factory: ExtensionFactory
})[] = []
