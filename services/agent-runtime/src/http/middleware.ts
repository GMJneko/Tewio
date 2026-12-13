import { timingSafeEqual } from 'node:crypto'
import type { Context, ErrorHandler, MiddlewareHandler } from 'hono'
import { cors } from 'hono/cors'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { ZodError } from 'zod'
import type { RuntimeConfig } from '../config.ts'
import { RuntimeError, type RuntimeErrorKind } from '../shared/errors.ts'

const STATUS_BY_ERROR_KIND: Record<RuntimeErrorKind, ContentfulStatusCode> = {
    invalid_input: 400,
    not_found: 404,
    state_conflict: 409
}

function errorBody(code: string, message: string) {
    return { error: { code, message } }
}

export function corsMiddleware(origins: readonly string[]): MiddlewareHandler {
    return cors({
        origin: (origin) => {
            if (!origin) return origins[0] ?? '*'
            return origins.includes('*') || origins.includes(origin) ? origin : ''
        },
        allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowHeaders: ['Authorization', 'Content-Type', 'Last-Event-ID'],
        exposeHeaders: ['Content-Type']
    })
}

function safeTokenEquals(actual: string, expected: string): boolean {
    const a = Buffer.from(actual, 'utf-8')
    const b = Buffer.from(expected, 'utf-8')
    return a.length === b.length && timingSafeEqual(a, b)
}

/** Bearer Token 鉴权（未配置 token 时放行；OPTIONS 预检始终放行）。 */
export function authMiddleware(token: string | null): MiddlewareHandler {
    return async (c, next) => {
        if (!token || c.req.method === 'OPTIONS') return next()
        const match = /^Bearer\s+(.+)$/i.exec((c.req.header('Authorization') ?? '').trim())
        if (!match || !safeTokenEquals(match[1], token)) {
            return c.json(errorBody('unauthorized', 'Missing or invalid Bearer token'), 401)
        }
        return next()
    }
}

/** 创建统一错误处理中间件，将异常映射为 JSON 错误响应：领域错误 → 4xx，Zod 校验错误 → 422，其余 → 500（云端模式隐藏内部错误信息）。 */
export function errorHandler(config: Pick<RuntimeConfig, 'mode'>): ErrorHandler {
    return (err: Error, c: Context) => {
        if (err instanceof RuntimeError) {
            return c.json(errorBody(err.code, err.message), STATUS_BY_ERROR_KIND[err.kind])
        }
        if (err instanceof ZodError) {
            const message = err.issues
                .map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message))
                .join('; ')
            return c.json(errorBody('validation_error', message), 422)
        }
        console.error('[tewio-runtime] Unhandled error:', err)
        const message = config.mode === 'local' ? err.message : 'Internal server error'
        return c.json(errorBody('internal_error', message), 500)
    }
}
