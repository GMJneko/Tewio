import { Hono } from 'hono'
import type { SessionService } from '../../services/session/session-service.ts'

/** 创建 Slash 命令查询 Router，支持按工作区或运行中的会话获取命令列表。 */
export function commandRoutes(sessions: SessionService): Hono {
    const app = new Hono()

    app.get('/', async (c) => {
        const { workspace_dir, session_id } = c.req.query()
        return c.json(await sessions.listCommands(workspace_dir, session_id))
    })

    return app
}
