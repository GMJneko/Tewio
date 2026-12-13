import { Hono } from 'hono'
import type { PluginService } from '../../services/plugin-service.ts'
import { readJsonBody } from '../request.ts'

/** 创建本地 Plugin 管理 Router，提供目录查询、安装、资源启停和移除接口。未配置鉴权令牌时仅开放查询。 */
export function pluginRoutes(plugins: PluginService, authConfigured: boolean): Hono {
    const app = new Hono()
    app.get('/', async (context) => context.json(await plugins.list()))
    // 全局鉴权在未配置令牌时放行。Plugin 变更可引入可执行代码，此时只允许上面的只读查询。
    app.use('*', async (context, next) => {
        if (!authConfigured) {
            return context.json(
                { error: { code: 'unauthorized', message: '管理插件需要配置 Runtime 鉴权令牌' } },
                401
            )
        }
        await next()
    })
    app.post('/', async (context) => {
        return context.json(await plugins.install(await readJsonBody(context)), 201)
    })
    app.put('/:id', async (context) => {
        await plugins.update(context.req.param('id'), await readJsonBody(context))
        return context.body(null, 204)
    })
    app.delete('/:id', async (context) => {
        await plugins.remove(context.req.param('id'))
        return context.body(null, 204)
    })
    return app
}
