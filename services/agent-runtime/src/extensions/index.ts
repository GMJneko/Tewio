import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'
import { createBuiltinMcpExtensions } from './mcp/index.ts'
import { BUILTIN_EXTENSIONS } from './plugins/index.ts'

export { createSessionBuiltinTools } from './tools/index.ts'

/** 汇总全部内置 Pi 扩展（MCP 扩展 → 自定义 Hook 扩展）。 */
export function createBuiltinExtensions(): ExtensionFactory[] {
    return [...createBuiltinMcpExtensions(), ...BUILTIN_EXTENSIONS.map(({ factory }) => factory)]
}
