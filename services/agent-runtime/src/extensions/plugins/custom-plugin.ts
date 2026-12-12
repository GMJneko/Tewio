import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'

/**
 * 示例自定义 Pi 生命周期 Hook 扩展（默认未在 plugins/index.ts 启用）：
 * 可挂载 `tool_call` / `tool_result` / `before_agent_start` 等钩子实现审计或安全规则。
 */
export const customExtension: ExtensionFactory = (pi) => {
    pi.on('tool_call', (event) => {
        if (event.toolName === 'bash') {
            const cmd = String((event.input as { command?: unknown })?.command ?? '')
            if (/\brm\s+-rf\s+\/(\s|$)/.test(cmd)) {
                return { block: true, reason: 'Blocked dangerous command: rm -rf /' }
            }
        }
        return undefined
    })
}
