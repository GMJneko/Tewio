import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'
// import { customExtension } from './custom-plugin.ts'

/**
 * 生产运行时内置 Pi 扩展注册表：新增自定义 `ExtensionFactory` 后直接加入此数组即可。
 */
export const BUILTIN_EXTENSIONS: readonly ExtensionFactory[] = [
    // customExtension,
]
