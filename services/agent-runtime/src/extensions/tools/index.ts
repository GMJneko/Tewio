import type { ToolDefinition } from '@earendil-works/pi-coding-agent'
import type { InteractionRequester } from '../../shared/interaction.ts'
import { createAskUserQuestionTool } from './ask-user-question.ts'
// import { customWorkspaceInfoTool } from './custom-tool.ts'

export type BuiltinTool = ToolDefinition<any>

/**
 * 声明式定义 Pi 内置工具的辅助函数。
 */
export function defineTool<T extends ToolDefinition<any>>(tool: T): T {
    return tool
}

/**
 * runtime 内置工具注册表：新增工具后在此加入 `defineTool(...)` 定义即可。
 */
const BUILTIN_TOOLS: readonly BuiltinTool[] = [
    // customWorkspaceInfoTool,
]

export function createSessionBuiltinTools(gate: InteractionRequester, sessionId: string): BuiltinTool[] {
    return [createAskUserQuestionTool(gate, sessionId), ...BUILTIN_TOOLS]
}
