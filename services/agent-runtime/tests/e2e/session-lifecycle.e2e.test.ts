import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { StartSessionResponseSchema, type SessionSnapshot } from '@tewio/protocol'
import { describe, expect, it } from 'vitest'
import { startFakeOpenAiServer } from './fake-openai.ts'
import { makeTempDir, readSseEvents, startTestRuntime } from './runtime-fixture.ts'

describe('Session lifecycle', () => {
    it('reserves the session from initialization through shutdown and lets readers await startup', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const starting = Promise.withResolvers<void>()
        const startAllowed = Promise.withResolvers<void>()
        const closing = Promise.withResolvers<void>()
        const closeAllowed = Promise.withResolvers<void>()
        const rt = await startTestRuntime({
            tewioHome,
            extensions: [(pi) => {
                pi.on('session_start', async () => {
                    starting.resolve()
                    await startAllowed.promise
                })
                pi.on('session_shutdown', async () => {
                    closing.resolve()
                    await closeAllowed.promise
                })
            }]
        })
        const fake = await startFakeOpenAiServer([{ kind: 'text', chunks: ['running'], holdOpen: true }])
        const url = `${rt.baseUrl}/sessions/reserved`
        const headers = rt.authHeaders
        const start = () => fetch(`${url}/start`, {
            method: 'POST', headers,
            body: JSON.stringify({
                prompt: 'start', workspace_dir: tewioHome,
                endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test' }
            })
        })
        try {
            const first = start()
            await starting.promise
            const snapshot = fetch(`${url}/snapshot`, { headers })
            expect((await start()).status).toBe(409)
            expect((await fetch(url, { method: 'DELETE', headers })).status).toBe(409)
            startAllowed.resolve()
            const response = await first
            expect(response.status).toBe(202)
            const { executionId } = StartSessionResponseSchema.parse(await response.json())
            expect(await (await snapshot).json()).toMatchObject({ executionId, session: { status: 'running' } })
            await expect.poll(() => fake.requests.length).toBe(1)
            const abort = fetch(`${url}/abort`, { method: 'POST', headers })
            await closing.promise
            expect((await start()).status).toBe(409)
            closeAllowed.resolve()
            expect((await abort).status).toBe(204)
            expect((await start()).status).toBe(202)
            const events = await readSseEvents(`${url}/stream`, headers)
            expect(events[0].executionId).not.toBe(executionId)
            expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
        } finally {
            startAllowed.resolve()
            closeAllowed.resolve()
            await rt.close()
            await fake.close()
        }
    })

    it.each(['input', 'before_agent_start', 'session_before_compact'] as const)(
        'cancels during %s without sending or recording the pending prompt',
        async (phase) => {
            const tewioHome = makeTempDir('tewio-home-')
            const fake = await startFakeOpenAiServer([
                { kind: 'text', chunks: ['first'] },
                { kind: 'text', chunks: ['second'], inputTokens: 80000 }
            ])
            let entered!: () => void
            let release!: () => void
            const ready = new Promise<void>((resolve) => { entered = resolve })
            const paused = new Promise<void>((resolve) => { release = resolve })
            const pause = async () => {
                entered()
                await paused
            }
            const lifecycle: string[] = []
            const rt = await startTestRuntime({
                tewioHome,
                extensions: [(pi) => {
                    pi.on('session_start', () => { lifecycle.push('start') })
                    if (phase === 'input') pi.on('input', async ({ text }) => {
                        if (text === 'unsent') await pause()
                        return { action: 'continue' }
                    })
                    if (phase === 'before_agent_start') pi.on('before_agent_start', pause)
                    if (phase === 'session_before_compact') pi.on('session_before_compact', pause)
                    pi.on('session_shutdown', async ({ reason }) => {
                        await new Promise<void>((resolve) => setImmediate(resolve))
                        pi.appendEntry('closed', { reason })
                        lifecycle.push(reason)
                    })
                }]
            })
            const headers = rt.authHeaders
            const url = `${rt.baseUrl}/sessions/cancel`
            const post = (route: string, body: object = {}) =>
                fetch(`${url}/${route}`, { method: 'POST', headers, body: JSON.stringify(body) })
            const start = (prompt: string, context_limit = 128000) => post('start', {
                workspace_dir: tewioHome, prompt,
                endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test', context_limit }
            })
            try {
                if (phase === 'session_before_compact') {
                    await start('first')
                    await readSseEvents(`${url}/stream`, headers)
                    await start('history '.repeat(16000))
                    await readSseEvents(`${url}/stream`, headers)
                    lifecycle.length = 0
                }
                const count = fake.requests.length
                expect((await start('unsent', phase === 'session_before_compact' ? 90000 : 128000)).status).toBe(202)
                await ready
                const abort = post('abort')
                // 以拒绝入队确认服务端已收到取消。此时直接等待 abort 响应会与尚未放行的钩子互等。
                await expect.poll(async () => (await post('follow-up', { message: 'queued' })).status).toBe(409)
                release()
                expect((await abort).status).toBe(204)
                expect.soft(lifecycle).toEqual(['start', 'quit'])
                const events = await readSseEvents(`${url}/stream`, headers)
                const types = events.map(({ event }) => event.type)
                expect(types).not.toContain('session.user.submitted')
                expect(types.filter((type) => type === 'session.execution.interrupted')).toHaveLength(1)
                expect(fake.requests).toHaveLength(count)
                const snapshot = await (await fetch(`${url}/snapshot`, { headers })).json() as SessionSnapshot
                expect(snapshot.session.status).toBe('aborted')
                expect(JSON.stringify(snapshot.messages)).not.toContain('unsent')
                expect((await start('resume')).status).toBe(202)
                await readSseEvents(`${url}/stream`, headers)
                expect(JSON.stringify(fake.requests.at(-1)?.body.messages)).not.toContain('unsent')
                expect(lifecycle).toEqual(['start', 'quit', 'start', 'quit'])
                const db = new DatabaseSync(join(tewioHome, 'tewio.db'), { readOnly: true })
                try {
                    expect(db.prepare(`SELECT * FROM session_entries WHERE json_extract(entry_json, '$.customType')='closed'`).all()).toHaveLength(count + 2)
                } finally {
                    db.close()
                }
            } finally {
                release()
                await rt.close()
                await fake.close()
            }
        }
    )

    it('closes extensions once on initialization failure, model failure and streaming abort', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const closed: string[] = []
        const rt = await startTestRuntime({ tewioHome, extensions: [(pi) => {
            pi.on('session_shutdown', (_, ctx) => { closed.push(ctx.sessionManager.getSessionId()) })
        }] })
        const fake = await startFakeOpenAiServer([
            { kind: 'error', status: 400, body: 'bad request' },
            { kind: 'text', chunks: ['partial'], holdOpen: true }
        ])
        const db = new DatabaseSync(join(tewioHome, 'tewio.db'))
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/sessions`
        const start = (id: string) => fetch(`${url}/${id}/start`, {
            method: 'POST', headers,
            body: JSON.stringify({ prompt: 'hello', workspace_dir: tewioHome, endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test' } })
        })
        try {
            db.exec(`CREATE TRIGGER reject_start BEFORE INSERT ON sessions WHEN NEW.session_id='init'
                     BEGIN SELECT RAISE(ABORT,'start failed'); END;`)
            expect((await start('init')).status).toBe(500)
            expect((await start('error')).status).toBe(202)
            const failed = await readSseEvents(`${url}/error/stream`, headers)
            expect(failed.at(-1)?.event.type).toBe('session.execution.failed')
            expect((await start('streaming')).status).toBe(202)
            const events = await readSseEvents(`${url}/streaming/stream`, headers, async ({ event }) => {
                if (event.type !== 'session.text.delta') return
                const abort = await fetch(`${url}/streaming/abort`, { method: 'POST', headers })
                expect(abort.status).toBe(204)
                expect(closed).toEqual(['init', 'error', 'streaming'])
            })
            expect(events.at(-1)?.event.type).toBe('session.execution.interrupted')
            expect(fake.requests).toHaveLength(2)
        } finally {
            db.close()
            await rt.close()
            await fake.close()
        }
    })

    it('drains a waiting session on shutdown before closing its database', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const closed: string[] = []
        const rt = await startTestRuntime({ tewioHome, extensions: [(pi) => {
            pi.on('session_shutdown', ({ reason }) => { closed.push(reason) })
        }] })
        const fake = await startFakeOpenAiServer([
            {
                kind: 'tool_call',
                callId: 'shutdown',
                name: 'ask_user_question',
                arguments: { questions: [{ id: 'wait', question: 'Continue?' }] }
            }
        ])
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/sessions/shutdown`
        let stopping: Promise<void> | undefined
        try {
            await fetch(`${url}/start`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    workspace_dir: tewioHome,
                    prompt: 'wait',
                    endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test-key' }
                })
            })
            const events = await readSseEvents(`${url}/stream`, headers, ({ event }) => {
                if (event.type === 'interaction.requested') stopping = rt.close()
            })
            await stopping
            expect(closed).toEqual(['quit'])
            expect(events.at(-1)?.event.type).toBe('session.execution.interrupted')
            const db = new DatabaseSync(join(tewioHome, 'tewio.db'), { readOnly: true })
            expect(db.prepare('SELECT status FROM sessions').get()?.status).toBe('aborted')
            db.close()
        } finally {
            await (stopping ?? rt.close())
            await fake.close()
        }
    })

    it('rejects invalid starts without reserving a workspace and filters before limiting', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const rt = await startTestRuntime({ tewioHome })
        const fake = await startFakeOpenAiServer([])
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/sessions/reuse`
        const start = (input: object) =>
            fetch(`${url}/start`, {
                headers,
                method: 'POST',
                body: JSON.stringify({ prompt: 'test', workspace_dir: tewioHome, ...input })
            })
        try {
            const malformed = await fetch(`${url}/start`, { headers, method: 'POST', body: '{' })
            expect(malformed.status).toBe(400)
            expect(await malformed.json()).toMatchObject({ error: { code: 'invalid_input' } })
            expect(
                (await start({ model: { provider_id: 'missing', model_id: 'unknown' } })).status
            ).toBe(400)
            expect((await fetch(url, { headers })).status).toBe(404)
            expect((await start({ thinking_level: 'unknown' })).status).toBe(422)
            const endpoint = { model: 'fake', base_url: fake.baseUrl }
            expect((await start({ endpoint })).status).toBe(400)
            expect(
                (await start({ endpoint, workspace_dir: join(tewioHome, 'tewio.db') })).status
            ).toBe(400)
            expect((await start({ endpoint: { ...endpoint, api_key: 'test-key' } })).status).toBe(
                202
            )
            await readSseEvents(`${url}/stream`, headers)
            const db = new DatabaseSync(join(tewioHome, 'tewio.db'))
            db.exec(`WITH RECURSIVE nums(num) AS (SELECT 1 UNION ALL SELECT num+1 FROM nums WHERE num<501)
                INSERT INTO sessions(session_id,workspace_dir,title,header_json,created_at,updated_at)
                SELECT num,'/other','other','{}','2099','2099' FROM nums`)
            db.close()
            const list = await fetch(
                `${rt.baseUrl}/sessions?workspace_dir=${encodeURIComponent(tewioHome)}`,
                { headers }
            )
            expect(await list.json()).toMatchObject([{ session_id: 'reuse' }])
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('rejects concurrent prompt on the same session_id and rotates api_key cleanly on next turn', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const workspace = makeTempDir('tewio-ws-')
        const fakeLlm = await startFakeOpenAiServer([
            {
                kind: 'error',
                status: 401,
                body: '{"error":{"message":"Invalid API key"}}'
            },
            { kind: 'text', chunks: ['Rotated key works!'] }
        ])

        const rt = await startTestRuntime({ tewioHome })
        try {
            const payload1 = JSON.stringify({
                prompt: 'First attempt',
                workspace_dir: workspace,
                endpoint: {
                    model: 'test-model',
                    base_url: fakeLlm.baseUrl,
                    api_protocol: 'openai-completions',
                    api_key: 'sk-bad-key'
                }
            })

            const [r1, r2] = await Promise.all([
                fetch(`${rt.baseUrl}/sessions/sess-race/start`, {
                    method: 'POST',
                    headers: rt.authHeaders,
                    body: payload1
                }),
                fetch(`${rt.baseUrl}/sessions/sess-race/start`, {
                    method: 'POST',
                    headers: rt.authHeaders,
                    body: payload1
                })
            ])
            expect([r1.status, r2.status].sort()).toEqual([202, 409])

            const events1 = await readSseEvents(
                `${rt.baseUrl}/sessions/sess-race/stream`,
                rt.authHeaders
            )
            expect(events1[events1.length - 1].event.type).toBe('session.execution.failed')

            // Turn 2 with rotated api_key
            const r3 = await fetch(`${rt.baseUrl}/sessions/sess-race/start`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    prompt: 'Second attempt',
                    endpoint: {
                        model: 'test-model',
                        base_url: fakeLlm.baseUrl,
                        api_protocol: 'openai-completions',
                        api_key: 'sk-good-key'
                    }
                })
            })
            expect(r3.status).toBe(202)
            const wrongExecution = await fetch(
                `${rt.baseUrl}/sessions/sess-race/stream?execution_id=${events1[0].executionId}`,
                { headers: rt.authHeaders }
            )
            expect(wrongExecution.status).toBe(409)
            const events2 = await readSseEvents(
                `${rt.baseUrl}/sessions/sess-race/stream`,
                rt.authHeaders
            )
            expect(events2[events2.length - 1].event.type).toBe('session.execution.succeeded')

            expect(fakeLlm.requests).toHaveLength(2)
            expect(fakeLlm.requests[0].authorization).toBe('Bearer sk-bad-key')
            expect(fakeLlm.requests[1].authorization).toBe('Bearer sk-good-key')
        } finally {
            await rt.close()
            await fakeLlm.close()
        }
    })
})
