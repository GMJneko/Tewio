import type { SessionSnapshot, SessionSummary } from '@tewio/protocol'
import { describe, expect, it, vi } from 'vitest'
import { startFakeOpenAiServer, type ScriptedResponse } from './fake-openai.ts'
import { makeTempDir, readSseEvents, startTestRuntime } from './runtime-fixture.ts'

describe('Session titles', () => {
    it('skips title generation if the user renames while the first input is being prepared', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const input = Promise.withResolvers<void>()
        const rt = await startTestRuntime({
            tewioHome,
            extensions: [(pi) => {
                pi.on('input', async () => {
                    await input.promise
                    return { action: 'continue' }
                })
            }]
        })
        const fake = await startFakeOpenAiServer([])
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/sessions/early-rename`
        try {
            const start = await fetch(`${url}/start`, {
                method: 'POST', headers,
                body: JSON.stringify({
                    workspace_dir: tewioHome, prompt: 'first',
                    endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test' }
                })
            })
            expect(start.status).toBe(202)
            const rename = await fetch(url, {
                method: 'PATCH', headers, body: JSON.stringify({ title: 'manual' })
            })
            expect(rename.status).toBe(200)
            input.resolve()
            const events = await readSseEvents(`${url}/stream`, headers)
            expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
            expect(await (await fetch(url, { headers })).json()).toMatchObject({ title: 'manual' })
            expect(fake.titleRequests).toHaveLength(0)
        } finally {
            input.resolve()
            await rt.close()
            await fake.close()
        }
    })

    it.each([
        { reply: { kind: 'text', chunks: ['“会话', '标题生成”'] }, expected: '会话标题生成' },
        { reply: { kind: 'text', chunks: ['  '] }, expected: '如何生成标题？' },
        { reply: { kind: 'error', status: 400, body: 'bad request' }, expected: '如何生成标题？' }
    ] satisfies { reply: ScriptedResponse; expected: string }[])('keeps the main reply independent of the title: $reply', async ({ reply, expected }) => {
        const tewioHome = makeTempDir('tewio-home-')
        let releaseTitle!: () => void
        const title = new Promise<ScriptedResponse>((resolve) => {
            releaseTitle = () => resolve(reply)
        })
        const fake = await startFakeOpenAiServer([], undefined, title)
        const rt = await startTestRuntime({ tewioHome })
        const url = `${rt.baseUrl}/sessions/title`
        try {
            const start = await fetch(`${url}/start`, {
                method: 'POST', headers: rt.authHeaders,
                body: JSON.stringify({
                    prompt: '如何生成标题？', workspace_dir: tewioHome,
                    endpoint: { model: 'test-model', api_key: 'test-key', base_url: fake.baseUrl }
                })
            })
            expect(start.status).toBe(202)
            const events = await readSseEvents(`${url}/stream`, rt.authHeaders)
            expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
            const list = await fetch(`${rt.baseUrl}/sessions`, { headers: rt.authHeaders })
            expect(await list.json()).toMatchObject([
                { title: '如何生成标题？', status: 'idle', title_pending: true }
            ])
            releaseTitle()
            await vi.waitFor(async () => {
                const response = await fetch(`${url}/snapshot`, { headers: rt.authHeaders })
                const snapshot = await response.json() as SessionSnapshot
                expect(snapshot.session.title_pending).toBeUndefined()
                expect(snapshot.session.title).toBe(expected)
                expect(snapshot.messages).toHaveLength(2)
                expect(JSON.stringify(snapshot.messages)).toContain('Done.')
            })
            expect(fake.titleRequests).toHaveLength(1)
            expect(fake.titleRequests[0].body.tools).toBeUndefined()
            expect(fake.titleRequests[0].body.messages).toHaveLength(2)
            expect(fake.titleRequests[0].body.messages?.[1].content).toBe('如何生成标题？')
        } finally {
            releaseTitle()
            await rt.close()
            await fake.close()
        }
    })

    it('lets a manual rename win over a pending title without interrupting the execution', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        let release!: () => void
        const lateTitle = new Promise<ScriptedResponse>((resolve) => {
            release = () => resolve({ kind: 'text', chunks: ['自动标题'] })
        })
        const fake = await startFakeOpenAiServer(
            [{ kind: 'text', chunks: ['working'], holdOpen: true }], undefined, lateTitle
        )
        const rt = await startTestRuntime({ tewioHome })
        const url = `${rt.baseUrl}/sessions/manual-title`
        const headers = rt.authHeaders
        const rename = (title: string) => fetch(url, {
            method: 'PATCH', headers, body: JSON.stringify({ title })
        })
        try {
            expect((await rename('不存在')).status).toBe(404)
            const started = await fetch(`${url}/start`, {
                method: 'POST', headers,
                body: JSON.stringify({
                    prompt: '第一条消息', workspace_dir: tewioHome,
                    endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test' }
                })
            })
            expect(started.status).toBe(202)
            await vi.waitFor(() => {
                expect(fake.titleRequests).toHaveLength(1)
                expect(fake.requests).toHaveLength(1)
            })
            for (const invalid of ['   ', '多\n行', 'a'.repeat(81)]) {
                expect((await rename(invalid)).status).toBe(422)
            }
            const before = await (await fetch(url, { headers })).json() as SessionSummary
            expect(before.title_pending).toBe(true)
            const response = await rename('  手动命名  ')
            expect(response.status).toBe(200)
            const updated = await response.json() as SessionSummary
            expect(updated).toMatchObject({ title: '手动命名', status: 'running', updated_at: before.updated_at })
            expect(updated.title_pending).toBeUndefined()
            release()
            expect((await fetch(url, { method: 'DELETE', headers })).status).toBe(409)
            expect((await fetch(`${url}/abort`, { method: 'POST', headers })).status).toBe(204)
            const snapshot = await fetch(`${url}/snapshot`, { headers })
            expect(await snapshot.json()).toMatchObject({ session: { title: '手动命名' } })
            expect((await fetch(url, { method: 'DELETE', headers })).status).toBe(204)
            expect((await fetch(url, { headers })).status).toBe(404)
        } finally {
            release()
            await rt.close()
            await fake.close()
        }
    })
})
