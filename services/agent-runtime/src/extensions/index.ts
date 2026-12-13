import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'
import { createBuiltinMcpExtensions } from './mcp/index.ts'
import { BUILTIN_EXTENSIONS } from './plugins/index.ts'

export { createSessionBuiltinTools } from './tools/index.ts'

/** 汇总内置 ExtensionFactory，先加载 MCP，再加载注册表中的 Pi Plugin。 */
export function createBuiltinExtensions(): ExtensionFactory[] {
    return [...createBuiltinMcpExtensions(), ...BUILTIN_EXTENSIONS.map(({ factory }) => factory)]
}
