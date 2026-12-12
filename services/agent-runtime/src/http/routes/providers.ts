import { Hono } from 'hono'
import {
    ConnectProviderRequestSchema,
    CustomProviderInputSchema,
    CustomProviderModelSchema,
    DiscoverModelsRequestSchema
} from '@tewio/protocol'
import type { ProviderService } from '../../services/provider-service.ts'
import { InvalidInputError } from '../../shared/errors.ts'
import { explicitKeys, readJsonBody } from '../request.ts'

export function providerRoutes(providers: ProviderService): Hono {
    const app = new Hono()

    app.get('/', async (c) => c.json(await providers.list()))
    app.post('/reload', async (c) => c.json(await providers.reload()))

    app.post('/discover-models', async (c) => {
        const body = DiscoverModelsRequestSchema.parse(await readJsonBody(c))
        return c.json(await providers.discoverModels(body))
    })

    app.put('/custom/:providerId', async (c) => {
        const input = CustomProviderInputSchema.parse(await readJsonBody(c))
        return c.json(await providers.upsertCustomProvider(c.req.param('providerId'), input))
    })

    app.delete('/custom/:providerId', async (c) => {
        await providers.deleteCustomProvider(c.req.param('providerId'))
        return c.body(null, 204)
    })

    app.put('/:providerId/models', async (c) => {
        const raw = await readJsonBody(c)
        const model = CustomProviderModelSchema.parse(raw)
        // 覆盖内置供应商模型时只写调用方显式携带的字段，其余保留内置默认能力
        return c.json(
            await providers.upsertModel(c.req.param('providerId'), model, explicitKeys(raw))
        )
    })

    // model_id 通过 query 传递以兼容含斜杠的模型 ID
    app.delete('/:providerId/models', async (c) => {
        const modelId = c.req.query('model_id')?.trim()
        if (!modelId) {
            throw new InvalidInputError('model_id query parameter is required')
        }
        return c.json(await providers.deleteModel(c.req.param('providerId'), modelId))
    })

    app.post('/:providerId/connect', async (c) => {
        const body = ConnectProviderRequestSchema.parse(await readJsonBody(c))
        return c.json(await providers.connectKey(c.req.param('providerId'), body.api_key))
    })

    app.delete('/:providerId/connect', async (c) => {
        await providers.disconnect(c.req.param('providerId'))
        return c.body(null, 204)
    })

    return app
}
