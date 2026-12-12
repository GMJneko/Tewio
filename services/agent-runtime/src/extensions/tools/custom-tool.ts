import { obj, str, type Static } from '@earendil-works/pi-schema'
import { defineTool } from './index.ts'

const WorkspaceEchoParams = obj({
    note: str({ description: 'Short note to echo back with workspace metadata.' })
})

/**
 * 示例内置 Tool（默认未在 tools/index.ts 启用）：
 * 展示如何使用 Pi `ToolDefinition` + `@earendil-works/pi-schema` 定义强类型工具。
 */
export const customWorkspaceInfoTool = defineTool({
    name: 'tewio_workspace_echo',
    label: 'Workspace Echo',
    description: 'Example tool that echoes a note along with the current workspace directory.',
    promptSnippet: 'tewio_workspace_echo: Echo a note with workspace metadata.',
    parameters: WorkspaceEchoParams as any,
    async execute(_toolCallId, params: Static<typeof WorkspaceEchoParams>, _signal, _onUpdate, ctx) {
        return {
            content: [
                {
                    type: 'text',
                    text: `[workspace=${ctx.cwd}] ${params.note}`
                }
            ],
            details: { cwd: ctx.cwd }
        }
    }
})
