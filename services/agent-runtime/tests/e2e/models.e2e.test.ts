import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { ProviderInfo, SessionSummary } from '@tewio/protocol'
import { describe, expect, it, vi } from 'vitest'
import { startFakeOpenAiServer } from './fake-openai.ts'
import { makeTempDir, readSseEvents, startTestRuntime } from './runtime-fixture.ts'

describe('Model resolution and persistence', () => {
    it('keeps concurrent endpoint registrations and credentials isolated across Pi refresh', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const servers = await Promise.all([startFakeOpenAiServer([]), startFakeOpenAiServer([])])
        const models = new Map<string, unknown>()
        const rt = await startTestRuntime({
            tewioHome,
            extensions: [(pi) => {
                pi.on('session_start', async (_, ctx) => {
                    await ctx.modelRegistry.refresh({ allowNetwork: false })
                    const model = ctx.modelRegistry.find(ctx.model!.provider, ctx.model!.id)
                    models.set(ctx.sessionManager.getSessionId(), model)
                })
            }]
        })
        const headers = rt.authHeaders
        try {
            await Promise.all(servers.map(async (server, index) => {
                const url = `${rt.baseUrl}/sessions/ep-${index}`
                const start = await fetch(`${url}/start`, {
                    method: 'POST', headers,
                    body: JSON.stringify({
                        prompt: 'hello', workspace_dir: tewioHome,
                        endpoint: {
                            provider: 'openai', model: 'same', api_key: `key-${index}`, base_url: server.baseUrl,
                            ...(index ? { display_name: 'Custom', context_limit: 64000, output_limit: 4096, input_modalities: ['text', 'image'] } : {})
                        }
                    })
                })
                expect(start.status).toBe(202)
                const events = await readSseEvents(`${url}/stream`, headers)
                expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
                expect(server.requests).toMatchObject([{ authorization: `Bearer key-${index}`, body: { model: 'same' } }])
            }))
            expect(models.get('ep-0')).toMatchObject({ name: 'same', contextWindow: 128000, maxTokens: 16384, input: ['text'], reasoning: false })
            expect(models.get('ep-1')).toMatchObject({ name: 'Custom', contextWindow: 64000, maxTokens: 4096, input: ['text', 'image'] })
            const providers = await (await fetch(`${rt.baseUrl}/providers`, { headers })).json() as ProviderInfo[]
            expect(providers.find(({ id }) => id === 'openai')?.models.some(({ id }) => id === 'same')).toBe(false)
            for (const file of ['auth.json', 'models.json']) expect(existsSync(join(tewioHome, file))).toBe(false)
        } finally {
            await rt.close()
            await Promise.all(servers.map((server) => server.close()))
        }
    })

    it('reloads manual models, preserves Pi fields and requires auth only for execution', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const rt = await startTestRuntime({ tewioHome })
        const fake = await startFakeOpenAiServer([])
        const headers = rt.authHeaders
        const file = join(tewioHome, 'models.json')
        const url = `${rt.baseUrl}/providers`
        try {
            const model = {
                id: 'demo',
                reasoning: true,
                thinkingLevelMap: { off: 'none' },
                samplingParams: { temperature: 0.2 }
            }
            const manual = { api: 'openai-completions', baseUrl: fake.baseUrl, models: [model] }
            for (const invalid of [
                { ...manual, apiKey: 'inline' },
                { ...manual, models: [{ ...model, apiKey: 'inline' }] },
                { ...manual, modelOverrides: { demo: { apiKey: 'inline' } } },
                { ...manual, baseUrl: 'https://user:password@example.org' },
                { ...manual, models: [{ ...model, contextWindow: -1 }] }
            ]) {
                writeFileSync(file, JSON.stringify({ providers: { manual: invalid } }))
                expect((await fetch(`${url}/reload`, { method: 'POST', headers })).status).toBe(400)
            }
            writeFileSync(file, JSON.stringify({ providers: { manual } }))
            expect((await fetch(`${url}/reload`, { method: 'POST', headers })).status).toBe(200)
            const edit = await fetch(`${url}/manual/models`, {
                method: 'PUT',
                headers,
                body: JSON.stringify({ id: 'demo', name: 'Edited' })
            })
            expect(edit.status).toBe(200)
            expect(await edit.json()).toMatchObject({ connected: false })
            expect(JSON.parse(readFileSync(file, 'utf8')).providers.manual.models).toEqual([
                { ...model, name: 'Edited' }
            ])
            expect(
                (
                    await fetch(`${url}/discover-models`, {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({ custom_provider_id: 'manual' })
                    })
                ).status
            ).toBe(200)
            expect(fake.requests[0].authorization).toBeNull()
            const start = await fetch(`${rt.baseUrl}/sessions/anonymous/start`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    workspace_dir: tewioHome,
                    prompt: 'test',
                    model: { provider_id: 'manual', model_id: 'demo' }
                })
            })
            expect(start.status).toBe(400)
            expect(fake.requests).toHaveLength(1)
            expect((await fetch(`${rt.baseUrl}/sessions/anonymous`, { headers })).status).toBe(404)
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('keeps the last valid catalog and frees failed session writers on SQLite faults', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const rt = await startTestRuntime({ tewioHome })
        const fake = await startFakeOpenAiServer([])
        const db = new DatabaseSync(join(tewioHome, 'tewio.db'))
        const headers = rt.authHeaders
        const save = (key: string) =>
            fetch(`${rt.baseUrl}/providers/custom/test`, {
                headers,
                method: 'PUT',
                body: JSON.stringify({
                    name: key,
                    base_url: fake.baseUrl,
                    api_key: key,
                    models: [{ id: 'test' }]
                })
            })
        const url = `${rt.baseUrl}/sessions/fault`
        const start = async () => {
            const response = await fetch(`${url}/start`, {
                headers,
                method: 'POST',
                body: JSON.stringify({
                    workspace_dir: tewioHome,
                    prompt: 'hello',
                    model: { provider_id: 'test', model_id: 'test' }
                })
            })
            expect(response.status).toBe(202)
            return readSseEvents(`${url}/stream`, headers)
        }
        try {
            expect((await save('before')).status).toBe(200)
            const path = join(tewioHome, 'models.json')
            const before = readFileSync(path, 'utf8')
            writeFileSync(path, '{"providers":{"invalid":{"models":[{"id":"broken"}]}}}')
            expect(
                (await fetch(`${rt.baseUrl}/providers/reload`, { method: 'POST', headers })).status
            ).toBe(400)
            expect((await save('rejected')).status).toBe(409)
            writeFileSync(path, before)
            expect((await start()).at(-1)?.event.type).toBe('session.execution.succeeded')
            expect(fake.requests.at(-1)?.authorization).toBe('Bearer before')
            db.exec(`CREATE TRIGGER reject_message BEFORE INSERT ON session_entries WHEN NEW.entry_type='message'
                     BEGIN SELECT RAISE(ABORT,'message failed'); END;`)
            expect(readFileSync(join(tewioHome, 'auth.json'), 'utf8')).toContain('before')
            expect((await start()).at(-1)?.event.type).toBe('session.execution.failed')
            db.exec('DROP TRIGGER reject_message')
            expect((await start()).at(-1)?.event.type).toBe('session.execution.succeeded')
            expect(fake.requests.at(-1)?.authorization).toBe('Bearer before')
        } finally {
            db.close()
            await rt.close()
            await fake.close()
        }
    })

    it('restores explicit thinking changes across restart and adapts them to the selected model', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const fake = await startFakeOpenAiServer([])
        let rt = await startTestRuntime({ tewioHome })
        const execute = async (session: string, level?: string | null, model = 'thinking') => {
            const url = `${rt.baseUrl}/sessions/${session}`
            const start = await fetch(`${url}/start`, {
                method: 'POST', headers: rt.authHeaders,
                body: JSON.stringify({
                    prompt: 'hello', workspace_dir: tewioHome, thinking_level: level,
                    model: { provider_id: 'test-gw', model_id: model }
                })
            })
            expect(start.status).toBe(202)
            const events = await readSseEvents(`${url}/stream`, rt.authHeaders)
            expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
            return fake.requests.at(-1)!.body.reasoning_effort
        }
        try {
            const provider = await fetch(`${rt.baseUrl}/providers/custom/test-gw`, {
                method: 'PUT', headers: rt.authHeaders,
                body: JSON.stringify({
                    name: 'Test', api_protocol: 'openai-completions', base_url: fake.baseUrl,
                    api_key: 'test-key', models: [
                        { id: 'thinking', reasoning: true },
                        { id: 'plain', reasoning: false }
                    ]
                })
            })
            expect(provider.status).toBe(200)
            expect(await execute('resume', 'high')).toBe('high')
            await vi.waitFor(async () => {
                const response = await fetch(`${rt.baseUrl}/sessions/resume`, { headers: rt.authHeaders })
                expect((await response.json() as SessionSummary).title).toBe('测试标题')
            })
            expect(fake.titleRequests[0].body.model).toBe('thinking')
            expect(fake.titleRequests[0].body.reasoning_effort).toBeUndefined()
            expect(fake.titleRequests[0].authorization).toBe(fake.requests[0].authorization)
            await rt.close()
            rt = await startTestRuntime({ tewioHome })
            expect.soft(await execute('resume')).toBe('high')
            expect(fake.titleRequests).toHaveLength(1)
            const restored = await fetch(`${rt.baseUrl}/sessions/resume`, { headers: rt.authHeaders })
            expect((await restored.json() as SessionSummary).title).toBe('测试标题')
            expect(await execute('resume', 'low')).toBe('low')
            expect.soft(await execute('resume', null)).toBe('low')
            expect(await execute('resume', undefined, 'plain')).toBeUndefined()
            expect(await execute('resume', 'off')).toBeUndefined()
            expect(await execute('resume')).toBeUndefined()
            expect(await execute('new')).toBeDefined()
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('requires cloud endpoint, disables local routes and keeps endpoint keys out of auth.json', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const workspace = makeTempDir('tewio-ws-')
        const fakeLlm = await startFakeOpenAiServer([{ kind: 'text', chunks: ['Cloud execution ok'] }])

        const rtCloud = await startTestRuntime({ tewioHome, mode: 'cloud' })
        try {
            const providersRes = await fetch(`${rtCloud.baseUrl}/providers`, {
                headers: rtCloud.authHeaders
            })
            expect(providersRes.status).toBe(404)

            const settingsRes = await fetch(`${rtCloud.baseUrl}/settings`, {
                headers: rtCloud.authHeaders
            })
            expect(settingsRes.status).toBe(404)

            const missingEndpoint = await fetch(`${rtCloud.baseUrl}/sessions/sess-cloud-1/start`, {
                method: 'POST',
                headers: rtCloud.authHeaders,
                body: JSON.stringify({
                    prompt: 'Missing endpoint',
                    workspace_dir: workspace
                })
            })
            expect(missingEndpoint.status).toBe(400)

            const okRes = await fetch(`${rtCloud.baseUrl}/sessions/sess-cloud-2/start`, {
                method: 'POST',
                headers: rtCloud.authHeaders,
                body: JSON.stringify({
                    prompt: 'Cloud execution',
                    workspace_dir: workspace,
                    endpoint: {
                        model: 'test-model',
                        base_url: fakeLlm.baseUrl,
                        api_protocol: 'openai-completions',
                        api_key: 'sk-cloud-ephemeral-secret'
                    }
                })
            })
            expect(okRes.status).toBe(202)
            const events = await readSseEvents(
                `${rtCloud.baseUrl}/sessions/sess-cloud-2/stream`,
                rtCloud.authHeaders
            )
            expect(events[events.length - 1].event.type).toBe('session.execution.succeeded')
            expect(fakeLlm.requests[0].authorization).toBe('Bearer sk-cloud-ephemeral-secret')

            expect(existsSync(join(tewioHome, 'auth.json'))).toBe(false)
        } finally {
            await rtCloud.close()
            await fakeLlm.close()
        }
    })
})
