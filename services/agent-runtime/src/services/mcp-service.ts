import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import { validateHeaderName, validateHeaderValue } from 'node:http'
import { isAbsolute, resolve } from 'node:path'
import type {
    McpConfig,
    McpServer,
    McpServerSummary,
    McpTestRequest,
    McpTestResult
} from '@tewio/protocol'
import { testMcpConnection, validateServer } from '../engine/pi/mcp.ts'
import { InvalidInputError, NotFoundError } from '../shared/errors.ts'
import type { McpStore } from '../storage/mcp-store.ts'

function directory(path: string) {
    if (!isAbsolute(path) || path.includes('\0'))
        throw new InvalidInputError('项目目录必须使用绝对路径')
    return resolve(path)
}

/** 编辑时不返回凭据。仅允许保留原来同一服务、相同目标和同名字段的值。 */
function fields(input: Record<string, string | null>, previous?: Record<string, string | null>) {
    return Object.fromEntries(
        Object.entries(input).map(([name, value]) => {
            const saved = previous && Object.hasOwn(previous, name) ? previous[name] : null
            const next = value ?? saved
            if (!next) throw new InvalidInputError('服务目标或字段已更改，请重新填写凭据或移除该项')
            return [name, next] as const
        })
    )
}

function resolveConfig(config: McpConfig, previous?: McpConfig) {
    const workspace_dirs = config.workspace_dirs && [
        ...new Set(config.workspace_dirs.map(directory))
    ]
    if (config.type === 'stdio') {
        const same =
            previous?.type === 'stdio' &&
            previous.command === config.command &&
            previous.cwd === config.cwd &&
            JSON.stringify(previous.args) === JSON.stringify(config.args)
        const env = fields(config.env, same ? previous.env : undefined)
        return { ...config, workspace_dirs, env }
    }
    const headers = fields(
        config.headers,
        previous?.type === 'http' && previous.url === config.url ? previous.headers : undefined
    )
    const seen = new Set<string>()
    for (const [name, value] of Object.entries(headers)) {
        try {
            validateHeaderName(name)
            validateHeaderValue(name, value)
        } catch {
            throw new InvalidInputError('请求头名称或值不合法')
        }
        const key = name.toLowerCase()
        if (seen.has(key)) throw new InvalidInputError('请求头名称重复')
        seen.add(key)
    }
    return { ...config, workspace_dirs, headers }
}

function publicServer({ id, config }: McpServer): McpServer {
    const keys = Object.keys(config.type === 'stdio' ? config.env : config.headers)
    const masked = Object.fromEntries(keys.map((key) => [key, null]))
    return {
        id,
        config:
            config.type === 'stdio' ? { ...config, env: masked } : { ...config, headers: masked }
    }
}

function connection(config: ReturnType<typeof resolveConfig>) {
    return config.type === 'http'
        ? { url: config.url, headers: config.headers }
        : {
              command: config.command,
              args: config.args,
              cwd: config.cwd ?? undefined,
              env: config.env
          }
}

function getServer(servers: McpServer[], id: string) {
    const found = servers.find((s) => s.id === id)
    if (!found) throw new NotFoundError('MCP 服务不存在')
    return found
}

/** 管理全局服务。读改写全程同步，连接测试只使用本次请求的配置副本。 */
export class McpService {
    private readonly probes = new Map<string, { result?: McpTestResult }>()

    constructor(private readonly store: McpStore) {}

    list(): McpServerSummary[] {
        return this.store.load().map((server) => ({
            ...publicServer(server),
            last_test: this.probes.get(server.id)?.result
        }))
    }

    private prepare(servers: McpServer[], input: McpConfig, id?: string) {
        const previous = id ? getServer(servers, id).config : undefined
        const config = resolveConfig(input, previous)
        validateServer(
            config.name,
            connection(config),
            servers.filter((s) => s.id !== id).map((s) => s.config.name)
        )
        return config
    }

    save(input: McpConfig, id?: string) {
        const servers = this.store.load()
        const saved = { id: id ?? randomUUID(), config: this.prepare(servers, input, id) }
        this.store.save(id ? servers.map((s) => (s.id === id ? saved : s)) : [...servers, saved])
        this.probes.delete(saved.id)
        return publicServer(saved)
    }

    remove(id: string) {
        const servers = this.store.load()
        const removed = getServer(servers, id)
        this.store.save(servers.filter((s) => s !== removed))
        this.probes.delete(id)
    }

    async test(request: McpTestRequest, signal: AbortSignal) {
        const servers = this.store.load()
        const input = request.config ?? getServer(servers, request.id!).config
        const config = this.prepare(servers, input, request.id)
        const dirs = config.workspace_dirs
        const workspace = request.workspace_dir
            ? directory(request.workspace_dir)
            : dirs?.length === 1
              ? dirs[0]
              : null
        if (workspace && dirs && !dirs.includes(workspace))
            throw new InvalidInputError('测试项目不在服务生效范围内')
        if (config.type === 'stdio') {
            if (!workspace) throw new InvalidInputError('请选择测试项目')
            if (!statSync(workspace, { throwIfNoEntry: false })?.isDirectory()) {
                throw new InvalidInputError('测试项目目录不存在')
            }
        }
        // 每次替换记录对象，旧请求晚到只会写入已经丢弃的对象。草稿测试不占用该记录。
        const probe: { result?: McpTestResult } = {}
        if (request.id && !request.config) this.probes.set(request.id, probe)
        const result = await testMcpConnection(connection(config), workspace, signal)
        if (!signal.aborted) probe.result = result
        return result
    }

    /** 每次 Execution 只读一次。保留给已开始的执行，不随管理页修改或删除而变化。 */
    forWorkspace(workspace: string) {
        return this.store
            .load()
            .filter(
                ({ config }) =>
                    config.enabled &&
                    (!config.workspace_dirs || config.workspace_dirs.includes(workspace))
            )
            .map(({ config }) => resolveConfig(config))
            .map((c) => ({
                name: c.name,
                config: { ...connection(c), exposure: 'direct' as const }
            }))
    }
}
