import { RuntimeModeSchema, type RuntimeMode } from '@tewio/protocol'

/** 进程级配置：来自命令行参数与环境变量。 */
export interface RuntimeConfig {
    mode: RuntimeMode
    host: string
    port: number
    authToken: string | null
    /** Tewio 数据目录；未配置时默认 ~/.tewio。 */
    tewioHome?: string
    corsOrigins: string[]
    sseKeepaliveMs: number
    version: string
}

const DEFAULT_CORS_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173', 'null']

export function loadConfig(
    argv: readonly string[] = process.argv.slice(2),
    env: NodeJS.ProcessEnv = process.env
): RuntimeConfig {
    let modeRaw = env.MODE?.trim() || 'local'
    let host = env.HOST?.trim() || '127.0.0.1'
    let portRaw = env.PORT?.trim() || '8765'

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i]
        if (arg === '--mode' && argv[i + 1]) {
            modeRaw = argv[++i]
        } else if (arg === '--host' && argv[i + 1]) {
            host = argv[++i]
        } else if (arg === '--port' && argv[i + 1]) {
            portRaw = argv[++i]
        }
    }

    const mode = RuntimeModeSchema.safeParse(modeRaw)
    if (!mode.success) {
        throw new Error(`Invalid MODE '${modeRaw}'. Expected 'local' or 'cloud'.`)
    }

    const port = Number.parseInt(portRaw, 10)
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`Invalid PORT '${portRaw}'`)
    }

    const corsRaw = env.TEWIO_CORS_ORIGINS?.trim()
    const corsOrigins = corsRaw
        ? corsRaw
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
        : DEFAULT_CORS_ORIGINS

    const keepaliveRaw = Number.parseFloat(env.SSE_KEEPALIVE_MS ?? '15000')
    const sseKeepaliveMs =
        Number.isFinite(keepaliveRaw) && keepaliveRaw >= 1000 ? Math.round(keepaliveRaw) : 15_000

    return {
        mode: mode.data,
        host,
        port,
        authToken: env.RUNTIME_AUTH_TOKEN?.trim() || null,
        tewioHome: env.TEWIO_HOME?.trim() || undefined,
        corsOrigins,
        sseKeepaliveMs,
        version: '0.1.0'
    }
}
