import { Hono } from 'hono'
import { McpConfigSchema, McpTestRequestSchema } from '@tewio/protocol'
import type { McpService } from '../../services/mcp-service.ts'
import { readJsonBody } from '../request.ts'

/** 本地 MCP 服务管理。只有测试可能启动程序或使用已保存的凭据。 */
export function mcpRoutes(mcp: McpService, authConfigured: boolean): Hono {
    const app = new Hono()
    app.use('*', async (c, next) => {
        if (!authConfigured)
            return c.json(
                { error: { code: 'unauthorized', message: '管理 MCP 需要配置 Runtime 鉴权令牌' } },
                401
            )
        await next()
    })
    app.get('/', (c) => c.json(mcp.list()))
    app.post('/', async (c) => c.json(mcp.save(McpConfigSchema.parse(await readJsonBody(c))), 201))
    app.put('/:id', async (c) =>
        c.json(mcp.save(McpConfigSchema.parse(await readJsonBody(c)), c.req.param('id')))
    )
    app.delete('/:id', (c) => {
        mcp.remove(c.req.param('id'))
        return c.body(null, 204)
    })
    app.post('/test', async (c) =>
        c.json(await mcp.test(McpTestRequestSchema.parse(await readJsonBody(c)), c.req.raw.signal))
    )
    return app
}
