import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CommandInfo, SessionSnapshot } from '@tewio/protocol'
import { describe, expect, it } from 'vitest'
import { startFakeOpenAiServer, type ScriptedResponse } from './fake-openai.ts'
import { makeTempDir, png, readSseEvents, startTestRuntime } from './runtime-fixture.ts'

describe('Message queue', () => {
    it('returns an accepted follow-up when its input hook outlives the running command', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const finishCommand = Promise.withResolvers<void>()
        const inputStarted = Promise.withResolvers<void>()
        const accept = Promise.withResolvers<void>()
        const rt = await startTestRuntime({
            tewioHome,
            extensions: [(pi) => {
                pi.registerCommand('pause', { handler: () => finishCommand.promise })
                pi.on('input', async ({ text }) => {
                    if (text === 'late') {
                        inputStarted.resolve()
                        await accept.promise
                    }
                    return { action: 'continue' }
                })
            }]
        })
        const fake = await startFakeOpenAiServer([])
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/sessions/late`
        const post = (route: string, body: object) =>
            fetch(`${url}/${route}`, { method: 'POST', headers, body: JSON.stringify(body) })
        try {
            const start = await post('start', {
                prompt: '/pause', workspace_dir: tewioHome,
                endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test' }
            })
            expect(start.status).toBe(202)
            const followUp = post('follow-up', { message: 'late' })
            await inputStarted.promise
            finishCommand.resolve()
            // 让命令返回，待本轮进入收尾后再放行已接收的输入。
            await new Promise<void>((resolve) => setImmediate(resolve))
            accept.resolve()
            expect((await followUp).status).toBe(204)
            const events = await readSseEvents(`${url}/stream`, headers)
            expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
            const snapshot = await (await fetch(`${url}/snapshot`, { headers })).json() as SessionSnapshot
            expect(snapshot.returned).toMatchObject([{ delivery: 'follow_up', text: 'late' }])
            expect(fake.requests).toHaveLength(0)
        } finally {
            finishCommand.resolve()
            accept.resolve()
            await rt.close()
            await fake.close()
        }
    })

    it('pins credentials during an execution and projects queued messages only at delivery', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const refreshed: string[] = []
        const rt = await startTestRuntime({
            tewioHome,
            extensions: [(pi) => {
                pi.on('session_start', async (_, ctx) => {
                    await ctx.modelRegistry.refresh({ allowNetwork: false })
                    const model = ctx.modelRegistry.find('pinned', 'chat')
                    if (model) refreshed.push(model.baseUrl)
                })
            }]
        })
        const script: ScriptedResponse[] = [
            {
                kind: 'tool_call',
                callId: 'ask-order',
                name: 'ask_user_question',
                arguments: { questions: [{ id: 'order', question: 'continue?' }] }
            }
        ]
        const fake = await startFakeOpenAiServer(script)
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/sessions/queue`
        const post = (route: string, body: object) =>
            fetch(`${url}/${route}`, { headers, method: 'POST', body: JSON.stringify(body) })
        const configure = (key: string) =>
            fetch(`${rt.baseUrl}/providers/custom/pinned`, {
                headers,
                method: 'PUT',
                body: JSON.stringify({
                    name: 'Pinned',
                    base_url: fake.baseUrl,
                    api_key: key,
                    models: [{ id: 'chat', input_modalities: ['text', 'image'] }]
                })
            })
        const start = () =>
            post('start', {
                prompt: 'same',
                workspace_dir: tewioHome,
                model: { provider_id: 'pinned', model_id: 'chat' }
            })
        const snapshot = async () =>
            (await (await fetch(`${url}/snapshot`, { headers })).json()) as SessionSnapshot
        try {
            expect((await configure('first')).status).toBe(200)
            expect((await start()).status).toBe(202)
            const events = await readSseEvents(`${url}/stream`, headers, async ({ event }) => {
                if (event.type !== 'interaction.requested') return
                expect((await configure('next')).status).toBe(200)
                for (const route of ['follow-up', 'steer', 'follow-up']) {
                    expect((await post(route, { message: 'same', images: [png] })).status).toBe(204)
                }
                const waiting = await snapshot()
                expect(waiting.pendingInteractions).toHaveLength(1)
                expect(waiting.queue.map((item) => item.imageCount)).toEqual([1, 1, 1])
                expect(waiting.queue[0]).not.toHaveProperty('images')
                expect(waiting.queue.map((item) => item.delivery)).toEqual([
                    'steer',
                    'follow_up',
                    'follow_up'
                ])
                expect(waiting.messages.filter((message) => message.type === 'user')).toHaveLength(
                    1
                )
                await post(`interactions/${event.data.interaction.id}/cancel`, {})
            })
            const consumed = events.flatMap(({ event }) =>
                event.type === 'session.user.submitted' ? [event.data] : []
            )
            expect(consumed.map((item) => item.delivery)).toEqual([
                'prompt',
                'steer',
                'follow_up',
                'follow_up'
            ])
            expect(consumed.slice(1).map((item) => item.images)).toEqual([[png], [png], [png]])
            const final = await snapshot()
            expect(
                final.messages.filter((message) => message.type === 'user').map((item) => item.id)
            ).toEqual(consumed.map((item) => item.messageId))
            expect(final.returned).toEqual([])
            expect(fake.requests.map((request) => request.authorization)).toEqual(
                Array(fake.requests.length).fill('Bearer first')
            )
            script[fake.requests.length] = script[0]
            expect((await start()).status).toBe(202)
            const resumed = await readSseEvents(`${url}/stream`, headers, async ({ event }) => {
                if (event.type !== 'interaction.requested') return
                for (const live of [await snapshot(), await snapshot()]) {
                    expect(live.messages.slice(0, final.messages.length)).toEqual(final.messages)
                    expect(live.messages.slice(final.messages.length).map(({ type }) => type))
                        .toEqual(['user', 'assistant'])
                }
                await post(`interactions/${event.data.interaction.id}/cancel`, {})
            })
            expect(resumed.some(({ event }) => event.type === 'interaction.requested')).toBe(true)
            expect(fake.requests.at(-1)?.authorization).toBe('Bearer next')
            expect(refreshed).toEqual([fake.baseUrl, fake.baseUrl])
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('manages pending messages by ID and lets Pi consume promoted and automatic messages once', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const inputs: string[] = []
        let entered!: () => void
        let release!: () => void
        const ready = new Promise<void>(resolve => { entered = resolve })
        const pause = new Promise<void>(resolve => { release = resolve })
        const rt = await startTestRuntime({
            tewioHome,
            extensions: [(pi) => {
                pi.on('input', async ({ text }) => {
                    inputs.push(text)
                    if (text === 'next') {
                        entered()
                        await pause
                    }
                    return { action: text === 'handled' ? 'handled' : 'continue' }
                })
            }]
        })
        const fake = await startFakeOpenAiServer([{
            kind: 'tool_call', callId: 'pause', name: 'ask_user_question',
            arguments: { questions: [{ id: 'go', question: 'continue?' }] }
        }])
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/sessions/managed`
        const post = (route: string, body: object = {}) =>
            fetch(`${url}/${route}`, { method: 'POST', headers, body: JSON.stringify(body) })
        const snapshot = async () =>
            (await (await fetch(`${url}/snapshot`, { headers })).json()) as SessionSnapshot
        try {
            expect((await post('start', {
                prompt: 'start', workspace_dir: tewioHome,
                endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test', input_modalities: ['text', 'image'] }
            })).status).toBe(202)
            let expected: string[] = []
            const events = await readSseEvents(`${url}/stream`, headers, async ({ event }) => {
                if (event.type !== 'interaction.requested') return
                expect((await post('queue', { message: '/compact' })).status).toBe(409)
                for (const message of ['same', 'same', 'deleted', 'handled', 'next']) {
                    expect((await post('queue', { message })).status).toBe(204)
                }
                expect((await post('queue', { message: '', images: [png] })).status).toBe(204)
                const { queue } = await snapshot()
                expect(inputs).toEqual(['start'])
                expect(queue.map(item => item.state)).toEqual(Array(6).fill('pending'))
                const [first, second, deleted, , next, photo] = queue
                expect(photo.imageCount).toBe(1)
                expect(photo).not.toHaveProperty('images')
                expect((await post(`queue/${second.id}/steer`)).status).toBe(204)
                expect((await post(`queue/${second.id}/withdraw`)).status).toBe(409)
                expect((await fetch(`${url}/queue/${deleted.id}`, { headers, method: 'DELETE' })).status).toBe(204)
                const withdrawn = await post(`queue/${photo.id}/withdraw`)
                expect(await withdrawn.json()).toMatchObject({ id: photo.id, text: '', images: [png] })
                expect((await post('queue', { message: 'edited', images: [png] })).status).toBe(204)
                const waiting = await snapshot()
                expect(waiting.queue[0]).toMatchObject({ id: second.id, state: 'queued', delivery: 'steer' })
                expected = [second.id, first.id, next.id, waiting.queue.at(-1)!.id]
                await post(`interactions/${event.data.interaction.id}/cancel`)
                // 自动投递正在运行输入钩子时，取回不能抢走已交给 Pi 的消息。
                await ready
                const competing = post(`queue/${next.id}/withdraw`)
                expect((await snapshot()).queue[0].id).toBe(next.id)
                release()
                expect((await competing).status).toBe(409)
            })
            const submitted = events.flatMap(({ event }) =>
                event.type === 'session.user.submitted' ? [event.data] : []
            ).slice(1)
            expect(submitted.map(item => item.messageId)).toEqual(expected)
            expect(submitted.map(item => item.delivery)).toEqual(['steer', 'follow_up', 'follow_up', 'follow_up'])
            expect(submitted.at(-1)?.images).toEqual([png])
            expect(inputs).toEqual(['start', 'same', 'same', 'handled', 'next', 'edited'])
            expect(JSON.stringify(fake.requests)).not.toContain('deleted')
            const final = await snapshot()
            expect(final.messages.filter(m => m.type === 'user').slice(1).map(m => m.id)).toEqual(expected)
            expect(final.returned).toEqual([])
        } finally {
            release()
            await rt.close()
            await fake.close()
        }
    })

    it('returns the failed automatic follow-up and all later drafts without sending them in cloud mode', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const rt = await startTestRuntime({
            tewioHome,
            mode: 'cloud',
            extensions: [pi => {
                pi.on('input', ({ text }) => {
                    if (text === 'blocked') throw new Error('automatic delivery failed')
                })
            }]
        })
        const fake = await startFakeOpenAiServer([{
            kind: 'tool_call', callId: 'wait', name: 'ask_user_question',
            arguments: { questions: [{ id: 'go', question: 'continue?' }] }
        }])
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/sessions/failed-queue`
        const post = (route: string, body: object) =>
            fetch(`${url}/${route}`, { method: 'POST', headers, body: JSON.stringify(body) })
        try {
            expect((await post('start', {
                prompt: 'start', workspace_dir: tewioHome,
                endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test' }
            })).status).toBe(202)
            const events = await readSseEvents(`${url}/stream`, headers, async ({ event }) => {
                if (event.type !== 'interaction.requested') return
                for (const message of ['blocked', 'later']) {
                    expect((await post('queue', { message })).status).toBe(204)
                }
                await post(`interactions/${event.data.interaction.id}/cancel`, {})
            })
            expect(events.at(-1)?.event.type).toBe('session.execution.failed')
            const final = await (await fetch(`${url}/snapshot`, { headers })).json() as SessionSnapshot
            expect(final.returned.map(item => item.text)).toEqual(['blocked', 'later'])
            expect(final.messages.filter(item => item.type === 'user')).toHaveLength(1)
            expect(fake.requests).toHaveLength(2)
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('keeps original queue identities through concurrent skill expansion, handled input and abort', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const skill = join(tewioHome, 'skills', 'queued')
        mkdirSync(skill, { recursive: true })
        writeFileSync(join(skill, 'SKILL.md'), '---\nname: queued\ndescription: Test\n---\nExpanded body')
        let entered!: () => void
        let release!: () => void
        const ready = new Promise<void>((resolve) => { entered = resolve })
        const pause = new Promise<void>((resolve) => { release = resolve })
        const rt = await startTestRuntime({
            tewioHome,
            extensions: [(pi) => {
                pi.registerCommand('label', { handler: async (args) => pi.setSessionName(args) })
                pi.on('input', async ({ text }) => {
                    if (text === 'handled') return { action: 'handled' }
                    if (text === 'pending') throw new Error('拒绝投递')
                    if (text === 'late') {
                        entered()
                        await pause
                    }
                    return { action: 'continue' }
                })
            }]
        })
        const fake = await startFakeOpenAiServer(['first', 'second'].map((callId) => ({
            kind: 'tool_call', callId, name: 'ask_user_question',
            arguments: { questions: [{ id: callId, question: 'continue?' }] }
        })))
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/sessions/skills-queue`
        const post = (route: string, body: object = {}) =>
            fetch(`${url}/${route}`, { method: 'POST', headers, body: JSON.stringify(body) })
        const snapshot = async () =>
            (await (await fetch(`${url}/snapshot`, { headers })).json()) as SessionSnapshot
        try {
            expect((await post('start', {
                prompt: 'start', workspace_dir: tewioHome,
                endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test' }
            })).status).toBe(202)
            let queued: SessionSnapshot['queue'] = []
            const events = await readSseEvents(`${url}/stream`, headers, async ({ event }) => {
                if (event.type !== 'interaction.requested') return
                if (!queued.length) {
                    const catalog = await fetch(`${rt.baseUrl}/commands?session_id=skills-queue`, { headers })
                    const names = (await catalog.json() as CommandInfo[]).map(item => item.name)
                    expect(names).toEqual(['label', 'skill:queued'])
                    expect((await post('steer', { message: '/compact' })).status).toBe(409)
                    expect((await post('queue', { message: '/label active' })).status).toBe(204)
                    const requests = await Promise.all([
                        post('follow-up', { message: 'handled' }),
                        post('follow-up', { message: '/skill:queued draft' }),
                        post('steer', { message: '/skill:queued now' })
                    ])
                    expect(requests.map(({ status }) => status)).toEqual([204, 204, 204])
                    queued = (await snapshot()).queue
                    expect(queued.map(({ text }) => text)).toEqual(['/skill:queued now', '/skill:queued draft'])
                    expect(queued.map(item => item.commandSource)).toEqual(['skill', 'skill'])
                    await post(`interactions/${event.data.interaction.id}/cancel`)
                } else {
                    expect((await post('queue', { message: 'pending' })).status).toBe(204)
                    const pending = (await snapshot()).queue.at(-1)!
                    const rejected = await post(`queue/${pending.id}/steer`)
                    expect(rejected.status).toBe(400)
                    expect(await rejected.text()).toContain('拒绝投递')
                    expect((await snapshot()).queue.at(-1)).toEqual(pending)
                    const late = post('steer', { message: 'late' })
                    await ready
                    const abort = post('abort')
                    await expect.poll(async () => (await snapshot()).pendingInteractions.length).toBe(0)
                    release()
                    expect((await late).status).toBe(204)
                    expect((await abort).status).toBe(204)
                }
            })
            const submitted = events.flatMap(({ event }) =>
                event.type === 'session.user.submitted' ? [event.data] : []
            )
            expect(submitted).toHaveLength(2)
            expect(submitted[1]).toMatchObject({
                messageId: queued[0].id, delivery: 'steer', text: '/skill:queued now', commandSource: 'skill'
            })
            expect(JSON.stringify(fake.requests[1].body.messages)).toContain('Expanded body')
            expect((await snapshot()).messages).toContainEqual(expect.objectContaining({
                id: queued[0].id, text: '/skill:queued now', commandSource: 'skill'
            }))
            expect((await snapshot()).session.title).toBe('active')
            expect((await snapshot()).returned).toEqual([
                { id: queued[1].id, delivery: 'follow_up', text: '/skill:queued draft', commandSource: 'skill' },
                expect.objectContaining({ delivery: 'follow_up', text: 'pending' }),
                expect.objectContaining({ delivery: 'steer', text: 'late' })
            ])
        } finally {
            release()
            await rt.close()
            await fake.close()
        }
    })
})
