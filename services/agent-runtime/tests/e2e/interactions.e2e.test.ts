import type { SessionSnapshot, SessionSummary } from '@tewio/protocol'
import { describe, expect, it } from 'vitest'
import { startFakeOpenAiServer } from './fake-openai.ts'
import { makeTempDir, png, readSseEvents, startTestRuntime } from './runtime-fixture.ts'

describe('User interactions', () => {
    it('keeps pending questions scoped to their execution when another session aborts', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const rt = await startTestRuntime({ tewioHome })
        const fake = await startFakeOpenAiServer(['first', 'second'].map((callId) => ({
            kind: 'tool_call',
            callId,
            name: 'ask_user_question',
            arguments: { questions: [{ id: 'confirm', question: 'Continue?' }] }
        })))
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/sessions`
        const post = (path: string, body = {}) =>
            fetch(`${url}/${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
        const snapshot = async (id: string) =>
            (await (await fetch(`${url}/${id}/snapshot`, { headers })).json()) as SessionSnapshot
        try {
            for (const id of ['a', 'b']) {
                const start = await post(`${id}/start`, {
                    prompt: 'ask', workspace_dir: tewioHome,
                    endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test' }
                })
                expect(start.status).toBe(202)
                await expect.poll(async () => (await snapshot(id)).session.status)
                    .toBe('waiting_interaction')
            }
            const [question] = (await snapshot('b')).pendingInteractions
            expect((await post(`a/interactions/${question.id}/cancel`)).status).toBe(404)
            expect((await post('a/abort')).status).toBe(204)
            expect(await snapshot('b')).toMatchObject({
                session: { status: 'waiting_interaction' }, pendingInteractions: [question]
            })
            expect((await post(`b/interactions/${question.id}/reply`, {
                kind: 'question', answers: { confirm: 'yes' }
            })).status).toBe(204)
            const events = await readSseEvents(`${url}/b/stream`, headers)
            expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
            expect((await snapshot('a')).pendingInteractions).toEqual([])
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('handles ask_user_question HITL interaction (reply, cancel, and abort while waiting)', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const workspace = makeTempDir('tewio-ws-')
        const fakeLlm = await startFakeOpenAiServer([
            {
                kind: 'tool_call',
                callId: 'call_ask_1',
                name: 'ask_user_question',
                arguments: {
                    title: 'Choose stack',
                    questions: [
                        {
                            id: 'db',
                            question: 'Which database?',
                            options: [
                                { label: 'SQLite', description: 'Embedded local DB' },
                                { label: 'PostgreSQL', description: 'Client-server DB' }
                            ]
                        }
                    ]
                }
            },
            { kind: 'text', chunks: ['Great, using SQLite!'] },
            {
                kind: 'tool_call',
                callId: 'call_ask_2',
                name: 'ask_user_question',
                arguments: {
                    questions: [
                        {
                            id: 'confirm',
                            question: 'Proceed with migration?',
                            options: [{ label: 'Yes' }, { label: 'No' }]
                        }
                    ]
                }
            },
            { kind: 'text', chunks: ['Understood, skipped question.'] },
            {
                kind: 'tool_call',
                callId: 'call_ask_3',
                name: 'ask_user_question',
                arguments: {
                    questions: [{ id: 'abort_q', question: 'Will be aborted?' }]
                }
            }
        ])

        const rt = await startTestRuntime({ tewioHome })
        try {
            // 1. Reply to ask_user_question
            const start1 = await fetch(`${rt.baseUrl}/sessions/sess-ask-reply/start`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    prompt: 'Ask me about database choice',
                    workspace_dir: workspace,
                    endpoint: {
                        model: 'test-model',
                        base_url: fakeLlm.baseUrl,
                        api_protocol: 'openai-completions',
                        api_key: 'sk-test-key'
                    }
                })
            })
            expect(start1.status).toBe(202)
            let sawWaitingStatus = false
            const events1 = await readSseEvents(
                `${rt.baseUrl}/sessions/sess-ask-reply/stream`,
                rt.authHeaders,
                async (ev) => {
                    if (ev.event.type === 'interaction.requested') {
                        expect(ev.event.data.interaction.kind).toBe('question')
                        const summary = (await (
                            await fetch(`${rt.baseUrl}/sessions/sess-ask-reply`, {
                                headers: rt.authHeaders
                            })
                        ).json()) as SessionSummary
                        if (summary.status === 'waiting_interaction') {
                            sawWaitingStatus = true
                        }
                        const reply = await fetch(
                            `${rt.baseUrl}/sessions/sess-ask-reply/interactions/${encodeURIComponent(ev.event.data.interaction.id)}/reply`,
                            {
                                method: 'POST',
                                headers: rt.authHeaders,
                                body: JSON.stringify({
                                    kind: 'question',
                                    answers: { db: ['SQLite'] }
                                })
                            }
                        )
                        expect(reply.status).toBe(204)
                    }
                }
            )
            expect(sawWaitingStatus).toBe(true)
            expect(events1.some((e) => e.event.type === 'interaction.replied')).toBe(true)
            expect(events1[events1.length - 1].event.type).toBe('session.execution.succeeded')
            expect(JSON.stringify(fakeLlm.requests[1].body.messages ?? [])).toContain('SQLite')

            // 2. Cancel ask_user_question
            const start2 = await fetch(`${rt.baseUrl}/sessions/sess-ask-cancel/start`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    prompt: 'Ask me to confirm',
                    workspace_dir: workspace,
                    endpoint: {
                        model: 'test-model',
                        base_url: fakeLlm.baseUrl,
                        api_protocol: 'openai-completions',
                        api_key: 'sk-test-key'
                    }
                })
            })
            expect(start2.status).toBe(202)
            const events2 = await readSseEvents(
                `${rt.baseUrl}/sessions/sess-ask-cancel/stream`,
                rt.authHeaders,
                async (ev) => {
                    if (ev.event.type === 'interaction.requested') {
                        const cancel = await fetch(
                            `${rt.baseUrl}/sessions/sess-ask-cancel/interactions/${encodeURIComponent(ev.event.data.interaction.id)}/cancel`,
                            {
                                method: 'POST',
                                headers: rt.authHeaders,
                                body: JSON.stringify({ reason: 'User dismissed' })
                            }
                        )
                        expect(cancel.status).toBe(204)
                    }
                }
            )
            expect(events2.some((e) => e.event.type === 'interaction.cancelled')).toBe(true)
            expect(events2[events2.length - 1].event.type).toBe('session.execution.succeeded')
            expect(JSON.stringify(fakeLlm.requests[3].body.messages ?? [])).toContain(
                'User dismissed'
            )

            // 3. Abort session while waiting on interaction
            const start3 = await fetch(`${rt.baseUrl}/sessions/sess-ask-abort/start`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    prompt: 'Ask and abort',
                    workspace_dir: workspace,
                    endpoint: {
                        model: 'test-model',
                        input_modalities: ['text', 'image'],
                        base_url: fakeLlm.baseUrl,
                        api_protocol: 'openai-completions',
                        api_key: 'sk-test-key'
                    }
                })
            })
            expect(start3.status).toBe(202)
            const events3 = await readSseEvents(
                `${rt.baseUrl}/sessions/sess-ask-abort/stream`,
                rt.authHeaders,
                async (ev) => {
                    if (ev.event.type === 'interaction.requested') {
                        for (const route of ['follow-up', 'steer']) {
                            const submitted = await fetch(
                                `${rt.baseUrl}/sessions/sess-ask-abort/${route}`,
                                {
                                    method: 'POST',
                                    headers: rt.authHeaders,
                                    body: JSON.stringify({ message: route, images: [png] })
                                }
                            )
                            expect(submitted.status).toBe(204)
                        }
                        const abort = await fetch(`${rt.baseUrl}/sessions/sess-ask-abort/abort`, {
                            method: 'POST',
                            headers: rt.authHeaders
                        })
                        expect(abort.status).toBe(204)
                    }
                }
            )
            expect(events3.some((e) => e.event.type === 'interaction.cancelled')).toBe(true)
            expect(events3[events3.length - 1].event.type).toBe('session.execution.interrupted')
            const restored = await fetch(`${rt.baseUrl}/sessions/sess-ask-abort/snapshot`, {
                headers: rt.authHeaders
            })
            expect(await restored.json()).toMatchObject({
                queue: [],
                returned: [{ text: 'follow-up', images: [png] }, { text: 'steer', images: [png] }]
            })
        } finally {
            await rt.close()
            await fakeLlm.close()
        }
    })
})
