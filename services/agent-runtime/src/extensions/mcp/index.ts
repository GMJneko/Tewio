import {
    createMcpExtension,
    type ExtensionFactory,
    type McpServerConfig
} from '@earendil-works/pi-coding-agent'
// import { customEnterpriseMcp } from './custom-mcp.ts'

export interface BuiltinMcpEntry {
    readonly name: string
    readonly config: McpServerConfig
}

/**
 * 生产运行时内置 MCP 注册表：新增 MCP 后在此加入声明式配置即可。
 */
export const BUILTIN_MCPS: readonly BuiltinMcpEntry[] = [
    // customEnterpriseMcp,
]

export function createBuiltinMcpExtensions(): ExtensionFactory[] {
    if (BUILTIN_MCPS.length === 0) return []
    const registerServers: ExtensionFactory = (pi) => {
        for (const entry of BUILTIN_MCPS) {
            pi.registerMcpServer(entry.name, entry.config)
        }
    }
    return [createMcpExtension(), registerServers]
}
