import { Hono } from 'hono'
import type { SkillService } from '../../services/skill-service.ts'

export function skillRoutes(skills: SkillService): Hono {
    const app = new Hono()

    app.get('/', async (c) => c.json(await skills.list(c.req.query('workspace_dir') ?? null)))

    return app
}
