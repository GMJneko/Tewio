import { Hono } from 'hono'
import type { SettingsService } from '../../services/settings-service.ts'
import { readJsonBody } from '../request.ts'

/** Tewio 本地偏好（仅本地模式挂载）。 */
export function settingsRoutes(settings: SettingsService): Hono {
    const app = new Hono()

    app.get('/', (c) => c.json(settings.get()))

    app.put('/', async (c) => c.json(await settings.update(await readJsonBody(c))))

    return app
}
