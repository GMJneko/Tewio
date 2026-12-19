import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { type SessionSnapshot, SessionSummarySchema } from '@tewio/protocol'
import { describe, expect, it } from 'vitest'
import { startFakeOpenAiServer } from './fake-openai.ts'
import { makeTempDir, png, readSseEvents, startTestRuntime } from './runtime-fixture.ts'

describe('Session forks', () => {
    it('copies the selected reply or the whole branch and resumes after deleting the source and restarting', async () => {
        const home = makeTempDir('tewio-fork-')
        const workspace = makeTempDir('tewio-workspace-')
        const prompts = join(workspace, '.pi', 'prompts')
        mkdirSync(prompts, { recursive: true })
        writeFileSync(join(prompts, 'plan.md'), 'Expanded instruction: $1')
        const fake = await startFakeOpenAiServer([
            { kind: 'text', chunks: ['first answer'] },
            { kind: 'text', chunks: ['later answer'] },
            { kind: 'text', chunks: ['child answer'] }
        ])
        let rt = await startTestRuntime({
            tewioHome: home,
            extensions: [
                (pi) => {
                    pi.on('session_start', () => {
                        pi.setSessionName('插件写入的历史标题')
                    })
                }
            ]
        })
        const headers = rt.authHeaders
        const url = (id: string) => `${rt.baseUrl}/sessions/${id}`
        const snapshot = async (id: string) =>
            (await (await fetch(`${url(id)}/snapshot`, { headers })).json()) as SessionSnapshot
        const rename = async (id: string, title: string) => {
            const res = await fetch(url(id), {
                method: 'PATCH',
                headers,
                body: JSON.stringify({ title })
            })
            expect(res.status).toBe(200)
        }
        const ask = async (id: string, prompt: string) => {
            const res = await fetch(`${url(id)}/start`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    prompt,
                    workspace_dir: workspace,
                    images: prompt.startsWith('/') ? [png] : undefined,
                    endpoint: {
                        model: 'chat',
                        base_url: fake.baseUrl,
                        api_key: 'test',
                        input_modalities: ['text', 'image']
                    }
                })
            })
            expect(res.status, await res.text()).toBe(202)
            const events = await readSseEvents(`${url(id)}/stream`, headers)
            expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
        }
        const fork = async (id: string, messageId?: string) => {
            const res = await fetch(`${url(id)}/fork`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ message_id: messageId })
            })
            expect(res.status).toBe(201)
            return SessionSummarySchema.parse(await res.json())
        }
        try {
            await ask('source', '/plan alpha')
            const first = (await snapshot('source')).messages
            expect(first[0]).toMatchObject({
                text: '/plan alpha',
                commandSource: 'prompt',
                images: [png]
            })
            await ask('source', 'later question')
            const title = '长标题'.repeat(26)
            await rename('source', title)
            const original = await snapshot('source')
            const child = await fork('source', first[1].id)
            const full = await fork('source')
            expect(new Set(['source', child.session_id, full.session_id]).size).toBe(3)
            for (const branch of [child, full]) {
                expect(branch).toMatchObject({
                    title: '[fork]' + title,
                    workspace_dir: workspace,
                    status: 'idle'
                })
                expect(branch.created_at).toBe(branch.updated_at)
                expect(branch.title_pending).toBeUndefined()
            }
            const list = await (await fetch(`${rt.baseUrl}/sessions`, { headers })).json()
            expect(list).toEqual([full, child, original.session])
            expect(await snapshot('source')).toEqual(original)
            expect(await snapshot(child.session_id)).toEqual({
                session: child,
                messages: first,
                executionId: null,
                seq: 0,
                queue: [],
                pendingInteractions: [],
                returned: []
            })
            expect((await snapshot(full.session_id)).messages).toEqual(original.messages)
            const nested = await fork(full.session_id)
            expect(nested.title).toBe('[fork][fork]' + title)
            expect(fake.requests).toHaveLength(2)
            expect(fake.titleRequests).toHaveLength(1)
            await rename(full.session_id, '独立命名')
            expect((await fetch(url('source'), { method: 'DELETE', headers })).status).toBe(204)
            await rt.close()
            rt = await startTestRuntime({ tewioHome: home })
            await ask(child.session_id, 'branch only')
            const context = JSON.stringify(fake.requests.at(-1)?.body.messages)
            expect(context).toContain('Expanded instruction: alpha')
            expect(context).toContain('first answer')
            expect(context).not.toContain('later question')
            expect(context).not.toContain('later answer')
            const continued = await snapshot(child.session_id)
            expect(continued.messages.slice(0, first.length)).toEqual(first)
            expect(continued.messages).toHaveLength(first.length + 2)
            expect(continued.session.title).toBe(child.title)
            expect((await snapshot(full.session_id)).session.title).toBe('独立命名')
            expect((await snapshot(nested.session_id)).messages).toEqual(original.messages)
            expect(fake.titleRequests).toHaveLength(1)
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('forks persisted replies during execution and keeps ephemeral conversations out of disk and navigation', async () => {
        const tewioHome = makeTempDir('tewio-ephemeral-')
        const fake = await startFakeOpenAiServer([
            { kind: 'text', chunks: ['history'] },
            { kind: 'text', chunks: ['in flight'], holdOpen: true },
            { kind: 'text', chunks: ['first reply'] },
            { kind: 'text', chunks: ['second reply'] },
            { kind: 'text', chunks: ['discard me'], holdOpen: true }
        ])
        let rt = await startTestRuntime({
            tewioHome,
            extensions: [
                (pi) => {
                    pi.on('before_agent_start', (event) => {
                        if (event.messageType === 'user' && event.prompt === 'first') {
                            return {
                                message: {
                                    customType: 'note',
                                    content: 'plugin context',
                                    display: false
                                }
                            }
                        }
                    })
                }
            ]
        })
        const db = new DatabaseSync(join(tewioHome, 'tewio.db'), { readOnly: true })
        const headers = rt.authHeaders
        const url = (id: string) => `${rt.baseUrl}/sessions/${id}`
        const post = (id: string, route: string, body: object = {}) =>
            fetch(`${url(id)}/${route}`, { method: 'POST', headers, body: JSON.stringify(body) })
        const start = (id: string, prompt: string) =>
            post(id, 'start', {
                prompt,
                workspace_dir: tewioHome,
                endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test' }
            })
        const snapshot = async (id: string): Promise<SessionSnapshot> =>
            (await (await fetch(`${url(id)}/snapshot`, { headers })).json()) as SessionSnapshot
        const ask = async (id: string, prompt: string) => {
            expect((await start(id, prompt)).status).toBe(202)
            const events = await readSseEvents(`${url(id)}/stream`, headers)
            expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
            return events
        }
        try {
            await ask('source', 'question')
            const original = await snapshot('source')
            const message_id = original.messages[1].id
            expect((await start('source', 'still working')).status).toBe(202)
            await expect.poll(() => fake.requests.length).toBe(2)
            expect((await post('source', 'fork')).status).toBe(409)
            expect((await post('source', 'fork', { message_id, kind: 'side_chat' })).status).toBe(
                422
            )
            const regular = await post('source', 'fork', { message_id })
            expect(regular.status).toBe(201)
            const saved = SessionSummarySchema.parse(await regular.json())
            expect(saved.kind).toBe('normal')
            expect((await snapshot(saved.session_id)).messages).toEqual(original.messages)
            const instruction = 'private initial context'
            const result = await post('source', 'fork', {
                kind: 'ephemeral',
                message_id,
                initial_message: instruction
            })
            expect(result.status).toBe(201)
            const { session_id: id, kind } = SessionSummarySchema.parse(await result.json())
            expect(kind).toBe('ephemeral')
            expect((await post(id, 'start', { prompt: 'bad', workspace_dir: '/' })).status).toBe(
                409
            )
            const events = await ask(id, 'first')
            expect(JSON.stringify(events)).not.toContain(instruction)
            const first = fake.requests[2].body.messages!
            expect(first.at(-3)).toMatchObject({ role: 'user', content: instruction })
            expect(first.at(-2)).toMatchObject({
                role: 'user',
                content: [{ type: 'text', text: 'first' }]
            })
            expect(JSON.stringify(first.at(-1))).toContain('plugin context')
            expect(JSON.stringify(first)).not.toContain('still working')
            await ask(id, 'second')
            const next = JSON.stringify(fake.requests[3].body.messages)
            expect(next).toContain('first reply')
            expect(next).not.toContain(instruction)
            const side = await snapshot(id)
            expect(side.session.kind).toBe('ephemeral')
            expect(side.messages).toHaveLength(6)
            expect(JSON.stringify(side)).not.toContain(instruction)
            expect((await snapshot('source')).executionId).toBeTruthy()
            expect((await fetch(url('source'), { method: 'DELETE', headers })).status).toBe(409)
            expect((await post('source', 'abort')).status).toBe(204)
            const discard = SessionSummarySchema.parse(
                await (await post('source', 'fork', { kind: 'ephemeral', message_id })).json()
            )
            expect((await start(discard.session_id, 'cancel me')).status).toBe(202)
            await expect.poll(() => fake.requests.length).toBe(5)
            expect(
                (await fetch(url(discard.session_id), { method: 'DELETE', headers })).status
            ).toBe(204)
            expect((await fetch(url(discard.session_id), { headers })).status).toBe(404)
            const list = await (await fetch(`${rt.baseUrl}/sessions`, { headers })).json()
            expect(list).toHaveLength(2)
            expect(JSON.stringify(list)).not.toContain(id)
            for (const table of ['sessions', 'session_entries']) {
                expect(
                    db.prepare(`SELECT 1 FROM ${table} WHERE session_id = ?`).get(id)
                ).toBeUndefined()
            }
            const promoted = SessionSummarySchema.parse(await (await post(id, 'fork')).json())
            expect(promoted.kind).toBe('normal')
            expect(promoted.title).toBe(saved.title)
            await rt.close()
            rt = await startTestRuntime({ tewioHome })
            expect((await fetch(url(id), { headers })).status).toBe(404)
            expect((await start(id, 'expired')).status).toBe(404)
            expect((await snapshot(promoted.session_id)).messages).toEqual(side.messages)
        } finally {
            db.close()
            await rt.close()
            await fake.close()
        }
    })

    it('rejects live leaf forks and invalid boundaries, and rolls back the entire copy on a write error', async () => {
        const tewioHome = makeTempDir('tewio-fork-')
        const rt = await startTestRuntime({ tewioHome })
        const fake = await startFakeOpenAiServer([
            {
                kind: 'tool_call',
                callId: 'wait',
                name: 'ask_user_question',
                arguments: { questions: [{ id: 'ok', question: 'Continue?' }] }
            }
        ])
        const db = new DatabaseSync(join(tewioHome, 'tewio.db'))
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/sessions/source`
        const post = (route: string, body: object = {}) =>
            fetch(`${url}/${route}`, { method: 'POST', headers, body: JSON.stringify(body) })
        try {
            expect((await post('fork')).status).toBe(404)
            expect(
                (
                    await post('start', {
                        prompt: 'ask',
                        workspace_dir: tewioHome,
                        endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test' }
                    })
                ).status
            ).toBe(202)
            const events = await readSseEvents(`${url}/stream`, headers, async ({ event }) => {
                if (event.type === 'interaction.requested') {
                    expect((await post('fork')).status).toBe(409)
                    await post(`interactions/${event.data.interaction.id}/cancel`)
                }
            })
            expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
            const { messages } = (await (
                await fetch(`${url}/snapshot`, { headers })
            ).json()) as SessionSnapshot
            expect(messages.map((m) => m.type)).toEqual(['user', 'assistant', 'assistant'])
            expect((await post('fork', { message_id: '' })).status).toBe(422)
            expect((await post('fork', { messageId: messages[2].id })).status).toBe(422)
            expect((await post('fork', { message_id: 'unknown' })).status).toBe(404)
            for (const m of messages.slice(0, 2)) {
                expect((await post('fork', { message_id: m.id })).status).toBe(400)
            }
            db.exec(`CREATE TRIGGER fail_copy BEFORE INSERT ON session_entries
                WHEN NEW.session_id != 'source' AND NEW.entry_type = 'message'
                BEGIN SELECT RAISE(ABORT, 'copy failed'); END;`)
            expect((await post('fork')).status).toBe(500)
            expect(db.prepare('SELECT session_id FROM sessions').all()).toEqual([
                { session_id: 'source' }
            ])
            db.exec('DROP TRIGGER fail_copy')
            const copy = await post('fork', { message_id: messages[2].id })
            expect(copy.status).toBe(201)
            const child = SessionSummarySchema.parse(await copy.json())
            const history = await fetch(`${rt.baseUrl}/sessions/${child.session_id}/messages`, {
                headers
            })
            expect(await history.json()).toEqual(messages)
        } finally {
            db.close()
            await rt.close()
            await fake.close()
        }
    })
})
