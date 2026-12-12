import { Hono } from 'hono'
import type { SkillService } from '../../services/skill-service.ts'

export function skillRoutes(skills: SkillService): Hono {
    const app = new Hono()

    app.get('/', (c) => c.json(skills.list(c.req.query('workspace_dir') ?? null)))

    return app
}
