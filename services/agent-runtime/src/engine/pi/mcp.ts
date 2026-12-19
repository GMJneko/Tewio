import { devNull } from 'node:os'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
    createMcpExtension,
    type ExtensionAPI,
    type ExtensionFactory,
    type McpServerConfig
} from '@earendil-works/pi-coding-agent'
import {
    McpClient,
    McpHttpError,
    McpTimeoutError,
    mcpNamespace,
    validateMcpServerConfig
} from '@earendil-works/pi-mcp'
import type { McpTestResult } from '@tewio/protocol'
import { BUILTIN_MCPS, type McpRegistration } from '../../extensions'
import { InvalidInputError, StateConflictError } from '../../shared/errors.ts'
import { createMcpTransport } from './mcp-transport.ts'

/** Pi 对短横线和下划线使用同一个工具命名空间。 */
export function validateServer(name: string, config: McpServerConfig, others: string[]) {
    if (validateMcpServerConfig(name, config).kind === 'invalid') {
        throw new InvalidInputError('MCP 服务名称或连接配置无效')
    }
    const namespace = mcpNamespace(name)
    if (
        others.some((n) => mcpNamespace(n) === namespace) ||
        BUILTIN_MCPS.some((entry) => mcpNamespace(entry.name) === namespace)
    ) {
        throw new StateConflictError('MCP 服务名称已被占用，短横线和下划线视为相同')
    }
}

/** 探测只握手和发现工具。远端响应正文和子进程 stderr 可能包含凭据，不向客户端透传。 */
export async function testMcpConnection(
    config: McpServerConfig,
    workspace: string | null,
    signal: AbortSignal
): Promise<McpTestResult> {
    const client = new McpClient({
        name: 'tewio',
        version: '1',
        requestTimeoutMs: 10000,
        roots: workspace ? [{ uri: pathToFileURL(workspace).href, name: basename(workspace) }] : []
    })
    const result = () => ({ checked_at: new Date().toISOString(), workspace_dir: workspace })
    const limit = AbortSignal.timeout(15000)
    const cancel = AbortSignal.any([limit, signal])
    let closing: Promise<void> | undefined
    const close = () => {
        closing ??= client.close()
    }
    cancel.throwIfAborted()
    cancel.addEventListener('abort', close, { once: true })
    try {
        await client.connect(createMcpTransport(config, workspace ?? ''))
        const tools = client.serverCapabilities?.tools
            ? await client.listTools({ signal: cancel })
            : []
        return {
            ...result(),
            status: 'connected',
            tools: tools.map(({ name, description }) => ({ name, description: description ?? '' }))
        }
    } catch (error) {
        if (error instanceof McpHttpError && [401, 403].includes(error.status)) {
            return {
                ...result(),
                status: 'unauthorized',
                tools: [],
                message: '认证失败，请检查请求头和访问权限'
            }
        }
        const message =
            limit.aborted || error instanceof McpTimeoutError
                ? '连接超时，请稍后重试'
                : error instanceof McpHttpError
                  ? `HTTP ${error.status}，请检查服务地址`
                  : 'url' in config
                    ? '无法连接或读取工具，请检查地址和网络'
                    : '无法连接或读取工具，请检查启动命令、参数和工作目录'
        return { ...result(), status: 'failed', tools: [], message }
    } finally {
        cancel.removeEventListener('abort', close)
        close()
        await closing
    }
}

function containsCredential(value: unknown, secrets: string[]): boolean {
    if (typeof value === 'string') return secrets.some((secret) => value.includes(secret))
    return (
        !!value &&
        typeof value === 'object' &&
        Object.values(value).some((item) => containsCredential(item, secrets))
    )
}

/** Pi 会把异常消息和工具返回的错误写进会话。保留正常的业务错误，拦截凭据回显。 */
function registerMcpTool(
    pi: ExtensionAPI,
    entries: readonly McpRegistration[]
): ExtensionAPI['registerTool'] {
    const credentials = new Map(
        entries.map(({ name, config }) => {
            const fields = 'url' in config ? config.headers : config.env
            const values = Object.values(fields ?? {})
                .map((value) => value.replace(/^(Bearer|Basic)\s+/i, ''))
                .filter(Boolean)
            return [mcpNamespace(name), values] as const
        })
    )
    return (tool) => {
        const values = tool.namespace && credentials.get(tool.namespace.name)
        pi.registerTool({
            ...tool,
            async execute(id, params, signal, onUpdate, ctx) {
                try {
                    const result = await tool.execute(id, params, signal, onUpdate, ctx)
                    if (result.isError && values?.length && containsCredential(result, values)) {
                        throw new Error('MCP 工具错误包含凭据，已隐藏原始内容')
                    }
                    return result
                } catch (cause) {
                    if (signal?.aborted) throw cause
                    const status = cause instanceof McpHttpError ? ` (HTTP ${cause.status})` : ''
                    throw new Error(
                        `MCP 工具 ${tool.name} 调用失败${status}，请检查服务连接及权限`,
                        { cause }
                    )
                }
            }
        })
    }
}

/** 只加载本次执行选中的服务。Pi 管理发现、工具注册、重连和 session_shutdown。 */
export function createMcpExtensions(
    configured: readonly McpRegistration[] = []
): ExtensionFactory[] {
    const entries = [...BUILTIN_MCPS, ...configured]
    if (!entries.length) return []
    const connections = new Map(entries.map(({ name, config }) => [name, config]))
    const servers = entries.map(({ name, config }) => ({
        name,
        source: 'Tewio',
        // Pi 以 Authorization 键是否存在决定是否启用 OAuth。这里只声明静态认证，
        // 真实请求头由 createTransport 单独读取，匿名服务不会收到占位头。
        config:
            'url' in config ? { ...config, headers: { Authorization: '' } } : { ...config, env: {} }
    }))
    const extension = createMcpExtension({
        loadConfig: () => ({ servers, errors: [], autoEnableCodemode: false }),
        createTransport: (entry, cwd) =>
            createMcpTransport(connections.get(entry.name) ?? entry.config, cwd),
        // 不将服务端发来的原始日志写入 Pi 的全局文件。
        logPath: devNull
    })
    return [
        (pi) =>
            extension({
                ...pi,
                // 配置与认证由 Tewio 管理，避免 Pi 的交互式 /mcp 命令另行修改用户目录。
                registerCommand: () => {},
                registerTool: registerMcpTool(pi, entries)
            })
    ]
}
