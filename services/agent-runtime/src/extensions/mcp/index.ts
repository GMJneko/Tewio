import type { McpServerEntry } from '@earendil-works/pi-coding-agent'

export type McpRegistration = Pick<McpServerEntry, 'name' | 'config'>

/** 在此注册随 Runtime 发布的内置 MCP 服务。 */
export const BUILTIN_MCPS: readonly McpRegistration[] = []
