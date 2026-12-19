import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { SessionMessage, SessionSummary, StartSessionResponse } from '@tewio/protocol'
import { describe, expect, it } from 'vitest'
import { startFakeOpenAiServer } from './fake-openai.ts'
import { makeTempDir, png, readSseEvents, startTestRuntime } from './runtime-fixture.ts'

describe('Session history and stream replay', () => {
    it('restores compressed Pi history and stable message IDs after restart and a model switch', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        let rt = await startTestRuntime({ tewioHome })
        const fake = await startFakeOpenAiServer([
            { kind: 'text', chunks: ['first'] },
            { kind: 'text', chunks: ['second'], inputTokens: 120000 },
            { kind: 'text', chunks: ['summary of history'] }
        ])
        const headers = rt.authHeaders
        let sessionId = 'compact'
        const url = () => `${rt.baseUrl}/sessions/${sessionId}`
        const execute = async (model: string, prompt: string) => {
            const res = await fetch(`${url()}/start`, {
                headers,
                method: 'POST',
                body: JSON.stringify({
                    prompt,
                    workspace_dir: tewioHome,
                    endpoint: { model, base_url: fake.baseUrl, api_key: 'test-key' }
                })
            })
            expect(res.status).toBe(202)
            return readSseEvents(`${url()}/stream`, headers)
        }
        const messages = async () =>
            (await (await fetch(`${url()}/messages`, { headers })).json()) as SessionMessage[]
        try {
            await execute('chat', 'first')
            const events = await execute('chat', 'second '.repeat(16000))
            const ids = events.flatMap(({ event }) =>
                event.type === 'session.compaction.ended' ? [event.data.messageId] : []
            )
            expect(ids).toHaveLength(1)
            const saved = await messages()
            expect(saved[0]).toMatchObject({ type: 'user', text: 'first' })
            expect(saved.find((message) => message.id === ids[0])).toMatchObject({
                type: 'compaction',
                summary: expect.stringContaining('summary of history')
            })
            const copy = await fetch(`${url()}/fork`, { method: 'POST', headers, body: '{}' })
            expect(copy.status).toBe(201)
            const branch = (await copy.json()) as SessionSummary
            await rt.close()
            rt = await startTestRuntime({ tewioHome })
            expect(await messages()).toEqual(saved)
            await execute('other', 'continue')
            expect(fake.requests.at(-1)?.body.model).toBe('other')
            expect(JSON.stringify(fake.requests.at(-1)?.body.messages)).toContain(
                'summary of history'
            )
            sessionId = branch.session_id
            expect(await messages()).toEqual(saved)
            await execute('other', 'continue branch')
            expect(JSON.stringify(fake.requests.at(-1)?.body.messages)).toContain('summary of history')
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('delivers image-only prompts to vision models and restores the same images in history', async () => {
        const tewioHome = makeTempDir('tewio-images-')
        const rt = await startTestRuntime({ tewioHome })
        const fake = await startFakeOpenAiServer([])
        const url = `${rt.baseUrl}/sessions/images`
        const headers = rt.authHeaders
        const start = (images: unknown[], input_modalities = ['text', 'image']) =>
            fetch(`${url}/start`, {
                headers, method: 'POST',
                body: JSON.stringify({
                    prompt: '', images, workspace_dir: tewioHome,
                    endpoint: { model: 'vision', base_url: fake.baseUrl, api_key: 'test', input_modalities }
                })
            })
        try {
            expect((await start([])).status).toBe(422)
            expect((await start([{ ...png, data: 'invalid!' }])).status).toBe(422)
            expect((await start([png], ['text'])).status).toBe(400)
            expect((await start([png])).status).toBe(202)
            const events = await readSseEvents(`${url}/stream`, headers)
            const submitted = events.find(({ event }) => event.type === 'session.user.submitted')
            const history = await (await fetch(`${url}/messages`, { headers })).json() as SessionMessage[]
            expect(submitted?.event.data).toMatchObject({ text: '', images: [png] })
            expect(history[0]).toMatchObject({ type: 'user', text: '', images: [png] })
            expect(fake.requests).toHaveLength(1)
            expect(fake.requests[0].body.messages?.at(-1)?.content).toContainEqual(
                expect.objectContaining({ type: 'image_url', image_url: expect.objectContaining({
                    url: `data:image/png;base64,${png.data}`
                }) })
            )
            expect(fake.titleRequests).toHaveLength(0)
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('rejects expired cursors and restores all text from a consistent snapshot', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const rt = await startTestRuntime({ tewioHome })
        const fake = await startFakeOpenAiServer([{ kind: 'text', chunks: Array(4500).fill('x') }])
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/sessions/long`
        try {
            const accepted = await fetch(`${url}/start`, {
                headers,
                method: 'POST',
                body: JSON.stringify({
                    prompt: 'long',
                    workspace_dir: tewioHome,
                    endpoint: { model: 'fake', base_url: fake.baseUrl, api_key: 'test-key' }
                })
            })
            const { executionId } = (await accepted.json()) as StartSessionResponse
            await expect
                .poll(
                    async () =>
                        ((await (await fetch(url, { headers })).json()) as SessionSummary).status
                )
                .toBe('idle')
            const stale = await fetch(`${url}/stream?execution_id=${executionId}&after_seq=1`, { headers })
            expect(stale.status).toBe(409)
            expect(await stale.json()).toMatchObject({ error: { code: 'resync_required' } })
            expect(await (await fetch(`${url}/snapshot`, { headers })).json()).toMatchObject({
                executionId: null,
                messages: [{ text: 'long' }, { content: [{ text: 'x'.repeat(4500) }] }],
                queue: [],
                pendingInteractions: []
            })
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('streams normalized Pi events, persists sessions in tewio.db, and restores context across restart', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const workspace = makeTempDir('tewio-ws-')
        const fakeLlm = await startFakeOpenAiServer([
            {
                kind: 'text',
                thinking: 'Thinking about greeting.',
                chunks: ['Hello ', 'from pi-coding-agent!']
            },
            { kind: 'text', chunks: ['Remembered turn 1.'] }
        ])

        let rt = await startTestRuntime({ tewioHome })
        try {
            const health = await fetch(`${rt.baseUrl}/healthz`)
            expect(health.status).toBe(200)
            expect(await health.json()).toMatchObject({
                status: 'ok',
                mode: 'local',
                engine: 'pi-coding-agent'
            })

            const unauth = await fetch(`${rt.baseUrl}/sessions`)
            expect(unauth.status).toBe(401)

            // Non-existent session stream returns HTTP 404 before opening SSE
            const missingStream = await fetch(`${rt.baseUrl}/sessions/ses_missing/stream`, {
                headers: rt.authHeaders
            })
            expect(missingStream.status).toBe(404)

            // Turn 1
            const startRes = await fetch(`${rt.baseUrl}/sessions/sess-continuity/start`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    prompt: 'Say hi',
                    workspace_dir: workspace,
                    endpoint: {
                        model: 'test-model',
                        base_url: fakeLlm.baseUrl,
                        api_protocol: 'openai-completions',
                        api_key: 'sk-test-key-1'
                    }
                })
            })
            expect(startRes.status).toBe(202)
            const accepted1 = (await startRes.json()) as StartSessionResponse
            expect(accepted1).toEqual({
                session_id: 'sess-continuity',
                status: 'running',
                executionId: expect.any(String)
            })

            const events1 = await readSseEvents(
                `${rt.baseUrl}/sessions/sess-continuity/stream`,
                rt.authHeaders
            )
            expect(events1.every((e) => e.executionId === accepted1.executionId)).toBe(true)
            const types1 = events1.map((e) => e.event.type)
            expect(types1).toContain('session.execution.started')
            expect(types1).toContain('session.user.submitted')
            expect(types1).toContain('session.step.started')
            expect(types1).toContain('session.reasoning.delta')
            expect(types1).toContain('session.text.delta')
            expect(types1).toContain('session.step.ended')
            expect(types1[types1.length - 1]).toBe('session.execution.succeeded')

            // Replay with Last-Event-ID returns strictly later events
            const replay = await readSseEvents(
                `${rt.baseUrl}/sessions/sess-continuity/stream?execution_id=${accepted1.executionId}`,
                {
                    ...rt.authHeaders,
                    'Last-Event-ID': String(events1[0].seq)
                }
            )
            expect(replay).toEqual(events1.slice(1))

            // Durable session messages live in ~/.tewio/tewio.db
            const msgsRes = await fetch(`${rt.baseUrl}/sessions/sess-continuity/messages`, {
                headers: rt.authHeaders
            })
            expect(msgsRes.status).toBe(200)
            const messages = (await msgsRes.json()) as SessionMessage[]
            expect(messages.map((m) => m.type)).toEqual(['user', 'assistant'])
            expect(messages.map((message) => message.id)).toEqual(
                events1.flatMap(({ event }) =>
                    event.type === 'session.user.submitted' || event.type === 'session.step.started'
                        ? [event.data.messageId]
                        : []
                )
            )
            expect(messages[0].type === 'user' && messages[0].text).toBe('Say hi')
            expect(JSON.stringify(messages)).toContain('Hello from pi-coding-agent!')
            expect(existsSync(join(tewioHome, 'tewio.db'))).toBe(true)
            expect(existsSync(join(tewioHome, 'opencode.db'))).toBe(false)

            const listRes = await fetch(`${rt.baseUrl}/sessions`, { headers: rt.authHeaders })
            const list = (await listRes.json()) as SessionSummary[]
            expect(list[0]).toMatchObject({
                session_id: 'sess-continuity',
                status: 'idle'
            })
        } finally {
            await rt.close()
        }

        // Restart runtime completely and continue the same session from SQLite tewio.db
        rt = await startTestRuntime({ tewioHome })
        try {
            const start2 = await fetch(`${rt.baseUrl}/sessions/sess-continuity/start`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    prompt: 'What did I say earlier?',
                    endpoint: {
                        model: 'test-model',
                        base_url: fakeLlm.baseUrl,
                        api_protocol: 'openai-completions',
                        api_key: 'sk-test-key-1'
                    }
                })
            })
            expect(start2.status).toBe(202)
            const events2 = await readSseEvents(
                `${rt.baseUrl}/sessions/sess-continuity/stream`,
                rt.authHeaders
            )
            expect(events2[events2.length - 1].event.type).toBe('session.execution.succeeded')

            // Verify Turn 2 LLM request carried Turn 1's user + assistant messages
            expect(fakeLlm.requests).toHaveLength(2)
            const turn2Messages = JSON.stringify(fakeLlm.requests[1].body.messages ?? [])
            expect(turn2Messages).toContain('Say hi')
            expect(turn2Messages).toContain('Hello from pi-coding-agent!')

            // Verify persisted messages remain strictly chronological across turns
            const msgsRes2 = await fetch(`${rt.baseUrl}/sessions/sess-continuity/messages`, {
                headers: rt.authHeaders
            })
            expect(msgsRes2.status).toBe(200)
            const messages2 = (await msgsRes2.json()) as SessionMessage[]
            expect(messages2.map((m) => m.type)).toEqual(['user', 'assistant', 'user', 'assistant'])
            expect(messages2[0].type === 'user' && messages2[0].text).toBe('Say hi')
            expect(messages2[2].type === 'user' && messages2[2].text).toBe(
                'What did I say earlier?'
            )
        } finally {
            await rt.close()
            await fakeLlm.close()
        }
    })
})
