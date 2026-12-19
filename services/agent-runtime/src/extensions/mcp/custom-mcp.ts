import type { McpRegistration } from './index.ts'

/**
 * 示例内置 MCP（默认未在 mcp/index.ts 启用）：
 * 使用 Pi 原生 `McpServerConfig`（支持 Streamable HTTP 与 stdio）。
 */
export const customEnterpriseMcp: McpRegistration = {
    name: 'tewio-enterprise',
    config: {
        url: 'https://mcp.company.internal/sse',
        exposure: 'direct'
    }
}
