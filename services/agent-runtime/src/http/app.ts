import { Hono } from 'hono'
import type { HealthResponse } from '@tewio/protocol'
import type { RuntimeConfig } from '../config.ts'
import type { RuntimeServices } from '../services/index.ts'
import { authMiddleware, corsMiddleware, errorHandler } from './middleware.ts'
import { commandRoutes } from './routes/commands.ts'
import { providerRoutes } from './routes/providers.ts'
import { mcpRoutes } from './routes/mcp.ts'
import { pluginRoutes } from './routes/plugins.ts'
import { sessionRoutes } from './routes/sessions.ts'
import { settingsRoutes } from './routes/settings.ts'
import { skillRoutes } from './routes/skills.ts'

export interface HttpAppOptions {
    config: RuntimeConfig
    services: RuntimeServices
}

/**
 * HTTP 传输层：只负责 CORS、鉴权、请求解析与错误映射，业务全部委托给 services。
 * `/settings`、`/providers`、`/mcp` 和 `/plugins` 仅在本地模式挂载。
 */
export function createHttpApp({ config, services }: HttpAppOptions): Hono {
    const app = new Hono()

    app.use('*', corsMiddleware(config.corsOrigins))
    app.onError(errorHandler(config))

    // 健康检查注册在鉴权之前，无需 Token
    app.get('/healthz', (c) => {
        const body: HealthResponse = {
            status: 'ok',
            mode: config.mode,
            version: config.version,
            engine: 'pi-coding-agent'
        }
        return c.json(body)
    })

    app.use('*', authMiddleware(config.authToken))

    app.route('/sessions', sessionRoutes(services.sessions, config))
    app.route('/commands', commandRoutes(services.sessions))
    app.route('/skills', skillRoutes(services.skills))
    if (config.mode === 'local') {
        if (!services.local) {
            throw new Error('Local runtime requires local services')
        }
        app.route('/settings', settingsRoutes(services.local.settings))
        app.route('/providers', providerRoutes(services.local.providers))
        app.route('/mcp', mcpRoutes(services.local.mcp, !!config.authToken))
        app.route('/plugins', pluginRoutes(services.local.plugins, !!config.authToken))
    }

    return app
}
