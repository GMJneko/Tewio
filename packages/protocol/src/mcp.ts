import { z } from 'zod'

/** null 范围表示全局。凭据值为 null 表示保留同一目标已有的值，删除键表示清除。 */
const common = {
    name: z
        .string()
        .trim()
        .regex(/^[a-zA-Z0-9_-]+$/, '服务名称仅支持字母、数字、下划线和短横线'),
    enabled: z.boolean(),
    workspace_dirs: z.array(z.string().trim().min(1)).min(1, '请至少选择一个项目').nullable()
}
const value = z
    .string()
    .min(1)
    .refine((text) => !text.includes('\0'))
    .nullable()
const http = z.strictObject({
    ...common,
    type: z.literal('http'),
    url: z.url({ protocol: /^https?$/, error: '请填写有效的 HTTP 或 HTTPS 地址' }).pipe(
        z.string().refine((raw) => {
            const url = new URL(raw)
            return !url.username && !url.password && !url.hash
        }, '请将认证信息填入请求头，服务地址不能包含用户名、密码或片段')
    ),
    headers: z.record(z.string().min(1), value)
})
const stdio = z.strictObject({
    ...common,
    type: z.literal('stdio'),
    command: z
        .string()
        .trim()
        .min(1, '请填写启动命令')
        .refine((text) => !text.includes('\0')),
    args: z.array(z.string().refine((text) => !text.includes('\0'))),
    cwd: z
        .string()
        .trim()
        .min(1)
        .refine((text) => !text.includes('\0'), '工作目录格式无效')
        .nullable(),
    env: z.record(z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/), value)
})

export const McpConfigSchema = z.discriminatedUnion('type', [stdio, http])
export type McpConfig = z.infer<typeof McpConfigSchema>

export const McpServerSchema = z.strictObject({ id: z.uuid(), config: McpConfigSchema })
export type McpServer = z.infer<typeof McpServerSchema>

/** 传 config 检测未保存的表单；编辑时附上原服务 ID，供 Runtime 解析保留的凭据。 */
export const McpTestRequestSchema = z
    .strictObject({
        id: z.uuid().optional(),
        config: McpConfigSchema.optional(),
        workspace_dir: z.string().trim().min(1).nullable().optional()
    })
    .refine(({ id, config }) => !!id || !!config, '请指定 MCP 服务或填写配置')
export type McpTestRequest = z.infer<typeof McpTestRequestSchema>

/** 最近一次手动检测仅随管理列表返回，不写入配置文件。 */
export interface McpServerSummary extends McpServer {
    last_test?: McpTestResult
}

export interface McpTestResult {
    status: 'connected' | 'unauthorized' | 'failed'
    checked_at: string
    workspace_dir: string | null
    tools: { name: string; description: string }[]
    message?: string
}
