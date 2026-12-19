import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { serve } from '@hono/node-server'
import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'
import type {
    CommandInfo,
    DiscoveredModel,
    LocalSettingsResponse,
    PluginCatalog,
    ProviderInfo,
    RuntimeEvent,
    RuntimeMode,
    SessionMessage,
    SessionSnapshot,
    SessionSummary,
    SkillInfo,
    StartSessionResponse
} from '@tewio/protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { createHttpApp } from '../../src/http/app.ts'
import { createRuntime } from '../../src/runtime.ts'

const png = {
    mimeType: 'image/png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
}

interface RecordedLlmRequest {
    url: string
    authorization: string | null
    body: {
        model?: string
        messages?: Array<{ role: string; content: unknown }>
        tools?: unknown[]
        reasoning_effort?: string
    }
}

type ScriptedResponse =
    | {
          kind: 'text'
          chunks: string[]
          thinking?: string
          inputTokens?: number
          holdOpen?: boolean
      }
    | {
          kind: 'tool_call'
          callId: string
          name: string
          arguments: Record<string, unknown>
      }
    | {
          kind: 'error'
          status: number
          body: string
      }

async function startFakeOpenAiServer(
    script: ScriptedResponse[],
    advertisedModels?: Array<{
        id: string
        name?: string
        context_length?: number
        max_output_tokens?: number
    }>,
    titleResponse: ScriptedResponse | Promise<ScriptedResponse> = { kind: 'text', chunks: ['测试标题'] }
): Promise<{
    baseUrl: string
    requests: RecordedLlmRequest[]
    titleRequests: RecordedLlmRequest[]
    close: () => Promise<void>
}> {
    const requests: RecordedLlmRequest[] = []
    const titleRequests: RecordedLlmRequest[] = []
    let turnIndex = 0

    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
        const chunks: Buffer[] = []
        req.on('data', (chunk: Buffer) => chunks.push(chunk))
        req.on('end', async () => {
            const raw = Buffer.concat(chunks).toString('utf-8')
            const body = raw ? JSON.parse(raw) : {}
            // Pi 的历史压缩同样可能只发两条消息且不带工具，标题请求不能消耗主对话的响应脚本。
            const isTitle = JSON.stringify(body.messages?.[0]?.content ?? '').includes('会话标题')
            const recorded = isTitle ? titleRequests : requests
            recorded.push({
                url: req.url ?? '',
                authorization: req.headers.authorization ?? null,
                body
            })

            if (req.method === 'GET' && req.url?.endsWith('/models')) {
                res.writeHead(200, { 'Content-Type': 'application/json' })
                res.end(
                    JSON.stringify({
                        object: 'list',
                        data: advertisedModels ?? [
                            {
                                id: 'qwen-coder',
                                name: 'Qwen Coder',
                                context_length: 131072,
                                max_output_tokens: 16384
                            },
                            { id: 'deepseek-r1', context_length: 200000 }
                        ]
                    })
                )
                return
            }

            const step = isTitle ? await titleResponse : script[turnIndex++] ?? { kind: 'text', chunks: ['Done.'] }

            if (step.kind === 'error') {
                res.writeHead(step.status, { 'Content-Type': 'application/json' })
                res.end(step.body)
                return
            }

            res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                Connection: 'keep-alive'
            })

            const writeSse = (payload: unknown): void => {
                res.write(`data: ${JSON.stringify(payload)}\n\n`)
            }

            if (step.kind === 'text') {
                if (step.thinking) {
                    writeSse({
                        id: 'chatcmpl-test',
                        object: 'chat.completion.chunk',
                        created: 1700000000,
                        model: body.model ?? 'test-model',
                        choices: [
                            {
                                index: 0,
                                delta: { role: 'assistant', reasoning_content: step.thinking },
                                finish_reason: null
                            }
                        ]
                    })
                }
                for (const textChunk of step.chunks) {
                    writeSse({
                        id: 'chatcmpl-test',
                        object: 'chat.completion.chunk',
                        created: 1700000000,
                        model: body.model ?? 'test-model',
                        choices: [
                            {
                                index: 0,
                                delta: { role: 'assistant', content: textChunk },
                                finish_reason: null
                            }
                        ]
                    })
                }
                if (step.holdOpen) return
                writeSse({
                    id: 'chatcmpl-test',
                    object: 'chat.completion.chunk',
                    created: 1700000000,
                    model: body.model ?? 'test-model',
                    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
                    usage: {
                        prompt_tokens: step.inputTokens ?? 25,
                        completion_tokens: 10,
                        total_tokens: (step.inputTokens ?? 25) + 10
                    }
                })
                res.write('data: [DONE]\n\n')
                res.end()
                return
            }

            if (step.kind === 'tool_call') {
                writeSse({
                    id: 'chatcmpl-tool',
                    object: 'chat.completion.chunk',
                    created: 1700000000,
                    model: body.model ?? 'test-model',
                    choices: [
                        {
                            index: 0,
                            delta: {
                                role: 'assistant',
                                tool_calls: [
                                    {
                                        index: 0,
                                        id: step.callId,
                                        type: 'function',
                                        function: {
                                            name: step.name,
                                            arguments: JSON.stringify(step.arguments)
                                        }
                                    }
                                ]
                            },
                            finish_reason: null
                        }
                    ]
                })
                writeSse({
                    id: 'chatcmpl-tool',
                    object: 'chat.completion.chunk',
                    created: 1700000000,
                    model: body.model ?? 'test-model',
                    choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
                    usage: { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 }
                })
                res.write('data: [DONE]\n\n')
                res.end()
            }
        })
    })

    await new Promise<void>((resolveListen) => {
        server.listen(0, '127.0.0.1', () => resolveListen())
    })
    const addr = server.address()
    if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind fake OpenAI server')
    }

    return {
        baseUrl: `http://127.0.0.1:${addr.port}/v1`,
        requests,
        titleRequests,
        close: () =>
            new Promise<void>((resolveClose) => {
                server.close(() => resolveClose())
            })
    }
}

async function startTestRuntime(options: {
    tewioHome: string
    authToken?: string
    mode?: RuntimeMode
    extensions?: ExtensionFactory[]
}): Promise<{
    baseUrl: string
    authHeaders: Record<string, string>
    close: () => Promise<void>
}> {
    const config = loadConfig(
        ['--mode', options.mode ?? 'local', '--host', '127.0.0.1', '--port', '0'],
        {
            TEWIO_HOME: options.tewioHome,
            RUNTIME_AUTH_TOKEN: options.authToken ?? 'test-secret-token'
        }
    )
    const runtime = createRuntime({
        mode: config.mode,
        tewioHome: config.tewioHome,
        extensions: options.extensions
    })
    await runtime.start()
    const app = createHttpApp({ config, services: runtime.services })

    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 })
    await new Promise<void>((resolveListen) => {
        if (server.listening) resolveListen()
        else server.once('listening', () => resolveListen())
    })
    const addr = server.address()
    if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind test runtime server')
    }

    return {
        baseUrl: `http://127.0.0.1:${addr.port}`,
        authHeaders: {
            Authorization: `Bearer ${options.authToken ?? 'test-secret-token'}`,
            'Content-Type': 'application/json'
        },
        close: async () => {
            await runtime.shutdown()
            await new Promise<void>((resolveClose) => server.close(() => resolveClose()))
        }
    }
}

async function readSseEvents(
    url: string,
    headers: Record<string, string>,
    onEvent?: (ev: RuntimeEvent) => Promise<void> | void
): Promise<RuntimeEvent[]> {
    const res = await fetch(url, { headers: { ...headers, Accept: 'text/event-stream' } })
    expect(res.status).toBe(200)
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    const events: RuntimeEvent[] = []
    let buffer = ''

    while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split(/\r?\n\r?\n/)
        buffer = parts.pop() ?? ''
        for (const rawBlock of parts) {
            const dataLines = rawBlock
                .split(/\r?\n/)
                .filter((line) => line.startsWith('data:'))
                .map((line) => line.slice(5).trim())
            if (dataLines.length === 0) continue
            const ev = JSON.parse(dataLines.join('\n')) as RuntimeEvent
            events.push(ev)
            if (onEvent) await onEvent(ev)
        }
    }
    return events
}

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix))
    tempDirs.push(dir)
    return dir
}

afterEach(() => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop()!
        rmSync(dir, { recursive: true, force: true })
    }
})

describe('TS agent-runtime E2E (Hono + Pi Agent + SQLite)', () => {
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

    it('restores compressed Pi history and stable message IDs after restart and a model switch', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        let rt = await startTestRuntime({ tewioHome })
        const fake = await startFakeOpenAiServer([
            { kind: 'text', chunks: ['first'] },
            { kind: 'text', chunks: ['second'], inputTokens: 120000 },
            { kind: 'text', chunks: ['summary of history'] }
        ])
        const headers = rt.authHeaders
        const url = () => `${rt.baseUrl}/sessions/compact`
        const run = async (model: string, prompt: string) => {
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
            await run('chat', 'first')
            const events = await run('chat', 'second '.repeat(16000))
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
            await rt.close()
            rt = await startTestRuntime({ tewioHome })
            expect(await messages()).toEqual(saved)
            await run('other', 'continue')
            expect(fake.requests.at(-1)?.body.model).toBe('other')
            expect(JSON.stringify(fake.requests.at(-1)?.body.messages)).toContain(
                'summary of history'
            )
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

    it('pins credentials during a run and projects queued messages only at delivery', async () => {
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
            const { runId } = (await accepted.json()) as StartSessionResponse
            await expect
                .poll(
                    async () =>
                        ((await (await fetch(url, { headers })).json()) as SessionSummary).status
                )
                .toBe('idle')
            const stale = await fetch(`${url}/stream?run_id=${runId}&after_seq=1`, { headers })
            expect(stale.status).toBe(409)
            expect(await stale.json()).toMatchObject({ error: { code: 'resync_required' } })
            expect(await (await fetch(`${url}/snapshot`, { headers })).json()).toMatchObject({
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
                runId: expect.any(String)
            })

            const events1 = await readSseEvents(
                `${rt.baseUrl}/sessions/sess-continuity/stream`,
                rt.authHeaders
            )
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
                `${rt.baseUrl}/sessions/sess-continuity/stream?run_id=${accepted1.runId}`,
                {
                    ...rt.authHeaders,
                    'Last-Event-ID': String(events1[0].seq)
                }
            )
            expect(replay.every((e) => e.seq > events1[0].seq)).toBe(true)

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

    it('installs and removes a versioned npm package through Pi without fetching during discovery', async () => {
        const tewioHome = makeTempDir('tewio-npm-')
        const source = makeTempDir('tewio-npm-package-')
        const pkg = { name: 'pi-extensions', version: '1.2.3', pi: { extensions: ['./example.ts'] } }
        writeFileSync(join(source, 'package.json'), JSON.stringify(pkg))
        writeFileSync(join(source, 'example.ts'), 'export default function example() {}')
        const archive = execFileSync('npm', ['pack', '--ignore-scripts', '--silent'], {
            cwd: source, encoding: 'utf8'
        }).trim()
        const requests: string[] = []
        const registry = createServer((req, res) => {
            requests.push(req.url!)
            if (req.url === '/example.tgz') return res.end(readFileSync(join(source, archive)))
            if (req.url !== '/pi-extensions') return res.writeHead(404).end()
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({
                name: pkg.name, 'dist-tags': { latest: pkg.version },
                versions: { [pkg.version]: { ...pkg, dist: { tarball: `http://${req.headers.host}/example.tgz` } } }
            }))
        })
        await new Promise<void>(ready => registry.listen(0, '127.0.0.1', ready))
        const address = registry.address()
        if (!address || typeof address === 'string') throw new Error('Cannot start registry')
        const rt = await startTestRuntime({ tewioHome })
        const headers = rt.authHeaders
        const url = `${rt.baseUrl}/plugins`
        const install = (source: string) => fetch(url, {
            method: 'POST', headers, body: JSON.stringify({ kind: 'npm', source })
        })
        const fake = await startFakeOpenAiServer([{ kind: 'text', chunks: ['pending'], holdOpen: true }])
        try {
            vi.stubEnv('npm_config_registry', `http://127.0.0.1:${address.port}/`)
            vi.stubEnv('npm_config_cache', join(tewioHome, 'cache'))
            vi.stubEnv('npm_config_fetch_retries', '0')
            expect((await install('pi install npm:pi-extensions; echo invalid')).status).toBe(400)
            expect((await install('git:example/test')).status).toBe(400)
            expect(requests).toEqual([])
            const response = await install('pi install npm:pi-extensions@1.2.3')
            expect(response.status, await response.text()).toBe(201)
            expect(requests).toContain('/example.tgz')
            const installed = join(tewioHome, 'npm', 'node_modules', pkg.name)
            expect(existsSync(installed)).toBe(true)
            requests.length = 0
            expect((await install('pi-extensions')).status).toBe(409)
            const catalog = await (await fetch(url, { headers })).json() as PluginCatalog
            const [plugin] = catalog.installed
            expect(plugin).toMatchObject({ name: pkg.name, version: pkg.version, kind: 'npm' })
            const session = `${rt.baseUrl}/sessions/npm`
            const start = await fetch(`${session}/start`, {
                method: 'POST', headers, body: JSON.stringify({
                    workspace_dir: tewioHome, prompt: 'hello',
                    endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test-key' }
                })
            })
            expect(start.status, await start.text()).toBe(202)
            const remove = () => fetch(`${url}/${plugin.id}`, { method: 'DELETE', headers })
            expect((await remove()).status).toBe(409)
            expect((await install('@example/next')).status).toBe(409)
            expect(requests).toEqual([])
            await fetch(`${session}/abort`, { method: 'POST', headers })
            expect((await remove()).status).toBe(204)
            expect(existsSync(installed)).toBe(false)
            expect(await (await install('not-found')).json()).toMatchObject({ error: { code: 'npm_failed' } })
            expect(await (await fetch(url, { headers })).json()).toMatchObject({ installed: [] })
        } finally {
            vi.unstubAllEnvs()
            registry.close()
            await rt.close()
            await fake.close()
        }
    })

    it('reports missing and broken plugins without losing management access or loading them in cloud mode', async () => {
        const tewioHome = makeTempDir('tewio-broken-')
        const source = join(tewioHome, 'broken.ts')
        writeFileSync(source, 'export default 123')
        const body = JSON.stringify({ kind: 'local', source })
        const fake = await startFakeOpenAiServer([])
        let rt = await startTestRuntime({ tewioHome, authToken: '' })
        const post = () => fetch(`${rt.baseUrl}/plugins`, { method: 'POST', headers: rt.authHeaders, body })
        const start = () => fetch(`${rt.baseUrl}/sessions/broken/start`, {
            headers: rt.authHeaders, method: 'POST', body: JSON.stringify({
                workspace_dir: tewioHome, prompt: 'hello',
                endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test-key' }
            })
        })
        try {
            expect((await post()).status).toBe(401)
            await rt.close()
            rt = await startTestRuntime({ tewioHome })
            const headers = rt.authHeaders
            expect((await post()).status).toBe(201)
            const failure = await start()
            expect(failure.status).toBe(400)
            expect(await failure.json()).toMatchObject({ error: { code: 'plugin_load_failed', message: expect.stringContaining('broken.ts') } })
            writeFileSync(source, `export default pi => pi.on('session_start', () => { throw new Error('startup') })`)
            const startup = await start()
            expect(startup.status).toBe(400)
            expect(await startup.json()).toMatchObject({ error: { code: 'plugin_execution_failed', message: expect.stringContaining('broken.ts') } })
            const list = async () => (await (await fetch(`${rt.baseUrl}/plugins`, { headers })).json() as PluginCatalog).installed[0]
            const plugin = await list()
            const url = `${rt.baseUrl}/plugins/${plugin.id}`
            const update = await fetch(url, { method: 'PUT', headers, body: JSON.stringify({ disabled: [plugin.resources[0].id] }) })
            expect(update.status).toBe(204)
            expect((await start()).status).toBe(202)
            await readSseEvents(`${rt.baseUrl}/sessions/broken/stream`, headers)
            expect((await fetch(url, { method: 'DELETE', headers })).status).toBe(204)
            writeFileSync(source, 'export default function fixed() {}')
            expect((await post()).status).toBe(201)
            expect((await start()).status).toBe(202)
            await readSseEvents(`${rt.baseUrl}/sessions/broken/stream`, headers)
            rmSync(source)
            expect((await list()).error).toContain('broken.ts')
            await rt.close()
            mkdirSync(join(tewioHome, 'prompts'))
            writeFileSync(join(tewioHome, 'prompts', 'private.md'), 'local template')
            rt = await startTestRuntime({ tewioHome, mode: 'cloud' })
            const commands = await fetch(`${rt.baseUrl}/commands`, { headers })
            expect((await commands.json() as CommandInfo[]).map(item => item.name)).toEqual(['compact'])
            expect((await post()).status).toBe(404)
            expect((await fetch(`${rt.baseUrl}/skills`, { headers })).status).toBe(200)
            expect((await start()).status).toBe(202)
            await readSseEvents(`${rt.baseUrl}/sessions/broken/stream`, headers)
            await rt.close()
            rt = await startTestRuntime({ tewioHome })
            expect((await fetch(`${rt.baseUrl}/plugins/${plugin.id}`, { method: 'DELETE', headers })).status).toBe(204)
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('lists and executes Pi slash commands with the same workspace resources and native arguments', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const workspace = makeTempDir('tewio-workspace-')
        const prompts = join(workspace, '.pi', 'prompts')
        mkdirSync(prompts, { recursive: true })
        mkdirSync(join(tewioHome, 'prompts'))
        writeFileSync(join(tewioHome, 'prompts', 'greet.md'), '---\ndescription: Global\n---\nGlobal $1')
        writeFileSync(join(prompts, 'greet.md'), '---\ndescription: Local\n---\nHello $1, from $2')
        const rt = await startTestRuntime({ tewioHome })
        const headers = rt.authHeaders
        const fake = await startFakeOpenAiServer([
            { kind: 'text', chunks: ['first'] },
            { kind: 'text', chunks: ['second'] },
            { kind: 'text', chunks: ['saved summary'] }
        ])
        const url = `${rt.baseUrl}/sessions/commands`
        const start = (prompt: string) => fetch(`${url}/start`, {
            method: 'POST', headers,
            body: JSON.stringify({
                prompt, workspace_dir: workspace,
                endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test' }
            })
        })
        const run = async (prompt: string) => {
            expect((await start(prompt)).status).toBe(202)
            const events = await readSseEvents(`${url}/stream`, headers)
            expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
            return events.map(({ event }) => event)
        }
        try {
            const commands = `${rt.baseUrl}/commands`
            expect((await fetch(commands)).status).toBe(401)
            const list = await fetch(`${commands}?workspace_dir=${encodeURIComponent(workspace)}`, { headers })
            expect(list.status).toBe(200)
            const catalog = await list.json() as CommandInfo[]
            expect(catalog.filter(item => item.name === 'greet')).toEqual([
                { name: 'greet', description: 'Local', source: 'prompt' }
            ])
            expect(catalog).toContainEqual(expect.objectContaining({ name: 'compact', source: 'builtin' }))
            expect(await (await fetch(commands, { headers })).json()).toContainEqual({
                name: 'greet', description: 'Global', source: 'prompt'
            })
            expect((await start('/compact')).status).toBe(400)
            expect((await fetch(url, { headers })).status).toBe(404)
            const invocation = '/greet "Jane Doe" Pi'
            const greeting = await run(invocation)
            expect(greeting.find(event => event.type === 'session.user.submitted')?.data)
                .toMatchObject({ text: invocation, commandSource: 'prompt' })
            expect(JSON.stringify(fake.requests[0].body.messages)).toContain('Hello Jane Doe, from Pi')
            await run('/etc/hosts ' + 'data '.repeat(24000))
            expect(JSON.stringify(fake.requests[1].body.messages)).toContain('/etc/hosts data')
            expect(JSON.stringify(fake.requests[1].body.messages)).toContain('Hello Jane Doe, from Pi')
            const events = await run('/compact keep-paths')
            expect(events).toContainEqual(expect.objectContaining({ type: 'session.compaction.started' }))
            expect(JSON.stringify(fake.requests[2].body.messages)).toContain('keep-paths')
            const end = events.find(event => event.type === 'session.compaction.ended')
            expect(end).toBeDefined()
            const saved = await (await fetch(`${url}/messages`, { headers })).json() as SessionMessage[]
            expect(saved.at(-1)).toMatchObject({
                id: end!.data.messageId, type: 'compaction', summary: expect.stringContaining('saved summary')
            })
            const users = saved.filter(message => message.type === 'user')
            expect(users).toHaveLength(2)
            expect(users[0]).toMatchObject({ text: invocation, commandSource: 'prompt' })
            expect(users[1]).not.toHaveProperty('commandSource')
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('loads selected Pi resources each run and merges package skills per workspace', async () => {
        const tewioHome = makeTempDir('tewio-plugins-')
        const source = makeTempDir('tewio-package-')
        const workspace = makeTempDir('tewio-workspace-')
        const local = join(workspace, '.agents', 'skills', 'notes')
        mkdirSync(local, { recursive: true })
        writeFileSync(join(local, 'SKILL.md'), '---\nname: notes\ndescription: Local\n---\nLocal')
        writeFileSync(join(source, 'package-command.md'), 'Package $1')
        writeFileSync(join(source, 'notes.md'), '---\nname: notes\ndescription: Package\n---\nNotes')
        writeFileSync(join(source, 'package.json'), JSON.stringify({
            name: 'example', pi: { extensions: ['./example.ts'], skills: ['./notes.md'], prompts: ['./package-command.md'] }
        }))
        writeFileSync(join(source, 'example.ts'), `
            import { Type } from 'typebox'
            import { defineTool, type ExtensionAPI } from '@earendil-works/pi-coding-agent'
            export default (pi: ExtensionAPI) => {
                pi.registerCommand('ask', {
                    handler: async (args) => pi.sendUserMessage('question: ' + args)
                })
                pi.registerCommand('label', {
                    description: 'Rename',
                    handler: async (args) => pi.setSessionName(args)
                })
                pi.on('before_agent_start', async ({ systemPrompt }) => ({ systemPrompt: systemPrompt + ' hook-active' }))
                pi.registerTool(defineTool({
                    name: 'example_tool', label: 'Example', description: 'Example', parameters: Type.Object({}),
                    async execute() { return { content: [{ type: 'text', text: 'example-result' }], details: {} } }
                }))
            }
        `)
        const fake = await startFakeOpenAiServer([
            { kind: 'tool_call', name: 'example_tool', callId: 'example', arguments: {} }
        ])
        let rt = await startTestRuntime({ tewioHome })
        const headers = rt.authHeaders
        const plugins = (method = 'GET', body?: unknown, path = '') => fetch(`${rt.baseUrl}/plugins${path}`, {
            method, headers, body: JSON.stringify(body)
        })
        const skills = async (dir: string) => (await fetch(
            `${rt.baseUrl}/skills?workspace_dir=${encodeURIComponent(dir)}`, { headers }
        )).json()
        const commands = async () => (await (await fetch(`${rt.baseUrl}/commands`, { headers })).json() as CommandInfo[])
            .map(({ name }) => name)
        const run = async (prompt = 'hello') => {
            const url = `${rt.baseUrl}/sessions/plugin-test`
            const start = await fetch(`${url}/start`, {
                method: 'POST', headers, body: JSON.stringify({
                    workspace_dir: tewioHome, prompt,
                    endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test-key' }
                })
            })
            expect(start.status, await start.text()).toBe(202)
            const events = await readSseEvents(`${url}/stream`, headers)
            expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
        }
        try {
            const input = { kind: 'local', source }
            expect((await plugins('POST', input)).status).toBe(201)
            expect((await plugins('POST', input)).status).toBe(409)
            const catalog = await (await plugins()).json() as PluginCatalog
            const [plugin] = catalog.installed
            expect(plugin.resources.map(item => [item.kind, item.enabled])).toEqual([
                ['extension', true], ['skill', true], ['prompt', true]
            ])
            expect(await commands()).toEqual(expect.arrayContaining(['label', 'skill:notes', 'package-command']))
            await run('/label new-title')
            expect(fake.requests).toHaveLength(0)
            const summary = await fetch(`${rt.baseUrl}/sessions/plugin-test`, { headers })
            expect(await summary.json()).toMatchObject({ title: 'new-title', status: 'idle' })
            expect(await skills(workspace)).toMatchObject([{ name: 'notes', source: 'workspace' }])
            expect(await skills(tewioHome)).toMatchObject([{ name: 'notes', source: 'package' }])
            await run('/package-command sample')
            expect(JSON.stringify(fake.requests[0].body.messages)).toContain('Package sample')
            expect(JSON.stringify(fake.requests[0].body.messages)).toContain('hook-active')
            expect(JSON.stringify(fake.requests[0].body.messages)).toContain(join(source, 'notes.md'))
            expect(JSON.stringify(fake.requests[1].body.messages)).toContain('example-result')
            await run('/ask sample')
            expect(JSON.stringify(fake.requests.at(-1)?.body.messages)).toContain('question: sample')
            const history = await fetch(`${rt.baseUrl}/sessions/plugin-test/messages`, { headers })
            const messages = await history.json() as SessionMessage[]
            expect(messages.slice(-2)).toMatchObject([
                { type: 'user', text: '/ask sample', commandSource: 'extension' },
                { type: 'assistant', stopReason: 'stop' }
            ])
            const path = `/${plugin.id}`
            expect((await plugins('PUT', { disabled: [plugin.resources[0].id, plugin.resources[2].id] }, path)).status).toBe(204)
            expect(await commands()).toEqual(['compact', 'skill:notes'])
            await rt.close()
            rt = await startTestRuntime({ tewioHome })
            await run()
            expect(JSON.stringify(fake.requests.at(-1)?.body.tools)).not.toContain('example_tool')
            expect(await skills(tewioHome)).toMatchObject([{ source: 'package' }])
            const other = makeTempDir('tewio-skill-package-')
            mkdirSync(join(other, 'skills'))
            writeFileSync(join(other, 'skills', 'notes.md'), '---\nname: notes\ndescription: Second\n---\nOther')
            const added = await plugins('POST', { kind: 'local', source: other })
            expect(added.status).toBe(201)
            const second = await added.json() as { id: string }
            expect(await skills(tewioHome)).toMatchObject([{ description: 'Package' }])
            expect((await plugins('PUT', { disabled: [plugin.resources[1].id] }, path)).status).toBe(204)
            expect(await skills(tewioHome)).toMatchObject([{ description: 'Second' }])
            expect(await skills(workspace)).toMatchObject([{ source: 'workspace' }])
            expect((await plugins('DELETE', undefined, `/${second.id}`)).status).toBe(204)
            expect(await skills(tewioHome)).toEqual([])
            await run()
            expect(JSON.stringify(fake.requests.at(-1)?.body.tools)).toContain('example_tool')
            expect(JSON.stringify(fake.requests.at(-1)?.body.messages?.[0])).not.toContain('notes.md')
            rmSync(join(source, 'notes.md'))
            const broken = await (await plugins()).json() as PluginCatalog
            expect(broken.installed[0].error).toContain('notes.md')
            expect((await plugins('DELETE', undefined, path)).status).toBe(204)
            expect(existsSync(join(source, 'example.ts'))).toBe(true)
            expect(await skills(tewioHome)).toEqual([])
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('uses the listed skill files for automatic discovery and explicit invocation', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const workspace = makeTempDir('tewio-workspace-')
        const global = join(tewioHome, 'skills', 'notes')
        const nested = join(workspace, '.agents', 'skills', 'docs', 'notes')
        const manual = join(tewioHome, 'manual.md')
        mkdirSync(global, { recursive: true })
        mkdirSync(nested, { recursive: true })
        writeFileSync(join(global, 'SKILL.md'), '---\nname: notes\ndescription: Global notes\n---\nGlobal body')
        writeFileSync(
            join(nested, 'SKILL.md'),
            '---\nname: notes\ndescription: >-\n  Workspace\n  notes\n---\nWorkspace body'
        )
        writeFileSync(
            manual,
            '---\nname: manual\ndescription: Manual only\ndisable-model-invocation: true\n---\nExplicit body'
        )
        writeFileSync(join(tewioHome, 'settings.json'), JSON.stringify({ skills: [manual] }))
        const rt = await startTestRuntime({ tewioHome })
        const fake = await startFakeOpenAiServer([])
        const headers = rt.authHeaders
        try {
            const list = await fetch(`${rt.baseUrl}/skills?workspace_dir=${encodeURIComponent(workspace)}`, { headers })
            expect.soft(await list.json()).toEqual([
                { name: 'manual', path: tewioHome, source: 'configured', description: 'Manual only' },
                { name: 'notes', path: nested, source: 'workspace', description: 'Workspace notes' }
            ])
            const url = `${rt.baseUrl}/sessions/skills`
            const start = await fetch(`${url}/start`, {
                method: 'POST', headers,
                body: JSON.stringify({
                    prompt: '/skill:manual sample', workspace_dir: workspace,
                    endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test-key' }
                })
            })
            expect(start.status).toBe(202)
            const events = await readSseEvents(`${url}/stream`, headers)
            expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
            const messages = fake.requests[0].body.messages ?? []
            const system = JSON.stringify(messages.filter(({ role }) => role !== 'user'))
            expect(system).toContain(join(nested, 'SKILL.md'))
            expect(system).not.toContain(join(global, 'SKILL.md'))
            expect(system).not.toContain(manual)
            expect(JSON.stringify(messages.find(({ role }) => role === 'user'))).toContain('Explicit body')
            const invocation = { text: '/skill:manual sample', commandSource: 'skill' }
            expect(events.find(({ event }) => event.type === 'session.user.submitted')?.event.data)
                .toMatchObject(invocation)
            const snapshot = await (await fetch(`${url}/snapshot`, { headers })).json() as SessionSnapshot
            expect(snapshot.messages[0]).toMatchObject(invocation)
            expect(JSON.stringify(snapshot.messages)).not.toContain('Explicit body')
        } finally {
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

    it('lets a manual rename win over a pending title without interrupting the run', async () => {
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

    it('restores explicit thinking changes across restart and adapts them to the selected model', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const fake = await startFakeOpenAiServer([])
        let rt = await startTestRuntime({ tewioHome })
        const run = async (session: string, level?: string | null, model = 'thinking') => {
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
            expect(await run('resume', 'high')).toBe('high')
            await vi.waitFor(async () => {
                const response = await fetch(`${rt.baseUrl}/sessions/resume`, { headers: rt.authHeaders })
                expect((await response.json() as SessionSummary).title).toBe('测试标题')
            })
            expect(fake.titleRequests[0].body.model).toBe('thinking')
            expect(fake.titleRequests[0].body.reasoning_effort).toBeUndefined()
            expect(fake.titleRequests[0].authorization).toBe(fake.requests[0].authorization)
            await rt.close()
            rt = await startTestRuntime({ tewioHome })
            expect.soft(await run('resume')).toBe('high')
            expect(fake.titleRequests).toHaveLength(1)
            const restored = await fetch(`${rt.baseUrl}/sessions/resume`, { headers: rt.authHeaders })
            expect((await restored.json() as SessionSummary).title).toBe('测试标题')
            expect(await run('resume', 'low')).toBe('low')
            expect.soft(await run('resume', null)).toBe('low')
            expect(await run('resume', undefined, 'plain')).toBeUndefined()
            expect(await run('resume', 'off')).toBeUndefined()
            expect(await run('resume')).toBeUndefined()
            expect(await run('new')).toBeDefined()
        } finally {
            await rt.close()
            await fake.close()
        }
    })

    it('supports three-state custom provider api_key updates in auth.json and skill discovery priority', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const workspace = makeTempDir('tewio-ws-')

        const globalSkillDir = join(tewioHome, 'skills', 'demo-skill')
        mkdirSync(globalSkillDir, { recursive: true })
        writeFileSync(
            join(globalSkillDir, 'SKILL.md'),
            '---\nname: demo-skill\ndescription: Global skill shadowed by workspace\n---\nGlobal\n'
        )

        const wsSkillDir = join(workspace, '.agents', 'skills', 'demo-skill')
        mkdirSync(wsSkillDir, { recursive: true })
        writeFileSync(
            join(wsSkillDir, 'SKILL.md'),
            '---\nname: demo-skill\ndescription: Workspace demo skill\n---\nInstructions\n'
        )

        const rt = await startTestRuntime({ tewioHome })
        try {
            const skillsRes = await fetch(
                `${rt.baseUrl}/skills?workspace_dir=${encodeURIComponent(workspace)}`,
                { headers: rt.authHeaders }
            )
            const skills = (await skillsRes.json()) as SkillInfo[]
            expect(skills).toEqual([
                expect.objectContaining({
                    name: 'demo-skill',
                    description: 'Workspace demo skill',
                    source: 'workspace'
                })
            ])

            const put1 = await fetch(`${rt.baseUrl}/providers/custom/dev-gw`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    name: 'Dev Gateway',
                    base_url: 'https://api.example.com/v1',
                    api_protocol: 'openai-completions',
                    api_key: 'sk-super-secret-key-99999999',
                    models: [
                        {
                            id: 'deepseek-chat',
                            name: 'DeepSeek Chat',
                            thinking_levels: ['low', 'medium', 'high'],
                            context_limit: 200000,
                            output_limit: 32768,
                            input_modalities: ['text', 'image']
                        }
                    ]
                })
            })
            expect(put1.status).toBe(200)
            const saved1 = (await put1.json()) as ProviderInfo
            expect(saved1.source).toBe('custom')
            expect(saved1.has_api_key).toBe(true)
            expect(saved1.models[0]).toMatchObject({
                id: 'deepseek-chat',
                provider_id: 'dev-gw',
                name: 'DeepSeek Chat',
                variants: ['low', 'medium', 'high'],
                context_limit: 200000,
                output_limit: 32768,
                input_modalities: ['text', 'image'],
                is_custom: true
            })
            expect(JSON.stringify(saved1)).not.toContain('sk-super-secret-key')

            const config = readFileSync(join(tewioHome, 'models.json'), 'utf8')
            expect(config).toContain('deepseek-chat')
            expect(config).not.toContain('sk-super-secret-key')
            expect(JSON.parse(readFileSync(join(tewioHome, 'auth.json'), 'utf8'))['dev-gw']).toEqual(
                { type: 'api_key', key: 'sk-super-secret-key-99999999' }
            )
            const put2 = await fetch(`${rt.baseUrl}/providers/custom/dev-gw`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    name: 'Dev Gateway',
                    base_url: 'https://api.example.com/v1',
                    api_protocol: 'openai-completions',
                    models: [
                        { id: 'deepseek-chat' },
                        { id: 'deepseek-reasoner', thinking_levels: ['off', 'xhigh', 'max'] }
                    ]
                })
            })
            expect(put2.status).toBe(200)
            const saved2 = (await put2.json()) as ProviderInfo
            expect(saved2.has_api_key).toBe(true)
            expect(saved2.models).toHaveLength(2)

            const put3 = await fetch(`${rt.baseUrl}/providers/custom/dev-gw`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    name: 'Dev Gateway',
                    base_url: 'https://api.example.com/v1',
                    api_protocol: 'openai-completions',
                    api_key: null,
                    models: [{ id: 'deepseek-reasoner' }]
                })
            })
            expect(put3.status).toBe(200)
            expect(await put3.json()).toMatchObject({ has_api_key: false, connected: false })
        } finally {
            await rt.close()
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
            const wrongRun = await fetch(
                `${rt.baseUrl}/sessions/sess-race/stream?run_id=${events1[0].runId}`,
                { headers: rt.authHeaders }
            )
            expect(wrongRun.status).toBe(409)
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

    it('requires cloud endpoint, disables local routes and keeps endpoint keys out of auth.json', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const workspace = makeTempDir('tewio-ws-')
        const fakeLlm = await startFakeOpenAiServer([{ kind: 'text', chunks: ['Cloud run ok'] }])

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
                    prompt: 'Cloud run',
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

    it('lists Pi built-in providers, connects/rotates/disconnects API key, supports overlays, and syncs default_model', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const rt = await startTestRuntime({ tewioHome })
        try {
            const listRes = await fetch(`${rt.baseUrl}/providers`, {
                headers: rt.authHeaders
            })
            expect(listRes.status).toBe(200)
            const initialProviders = (await listRes.json()) as ProviderInfo[]
            expect(initialProviders.length).toBeGreaterThan(10)
            const openaiBefore = initialProviders.find((p) => p.id === 'openai')
            expect(openaiBefore).toBeDefined()
            expect(openaiBefore?.source).toBe('builtin')
            expect(openaiBefore?.supports_key).toBe(true)

            const connectRes = await fetch(`${rt.baseUrl}/providers/openai/connect`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({ api_key: 'sk-openai-first' })
            })
            expect(connectRes.status).toBe(200)
            const connected = (await connectRes.json()) as ProviderInfo
            expect(connected.id).toBe('openai')
            expect(connected.connected).toBe(true)
            expect(connected.connection_type).toBe('credential')
            expect(connected.has_api_key).toBe(true)
            expect(connected.models.length).toBeGreaterThan(0)

            // Add and delete a custom model overlay on a built-in provider
            const addBuiltinModelRes = await fetch(`${rt.baseUrl}/providers/openai/models`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    id: 'gpt-custom-preview',
                    name: 'GPT Custom Preview',
                    thinking_levels: ['low', 'high', 'max'],
                    context_limit: 256000,
                    output_limit: 32768,
                    input_modalities: ['text', 'image']
                })
            })
            expect(addBuiltinModelRes.status).toBe(200)
            const withCustomModel = (await addBuiltinModelRes.json()) as ProviderInfo
            const addedModel = withCustomModel.models.find((m) => m.id === 'gpt-custom-preview')
            expect(addedModel).toMatchObject({
                id: 'gpt-custom-preview',
                name: 'GPT Custom Preview',
                variants: ['low', 'high', 'max'],
                context_limit: 256000,
                output_limit: 32768,
                is_custom: true
            })

            const delBuiltinModelRes = await fetch(
                `${rt.baseUrl}/providers/openai/models?model_id=${encodeURIComponent('gpt-custom-preview')}`,
                { method: 'DELETE', headers: rt.authHeaders }
            )
            expect(delBuiltinModelRes.status).toBe(200)
            const afterDelCustomModel = (await delBuiltinModelRes.json()) as ProviderInfo
            expect(afterDelCustomModel.models.some((m) => m.id === 'gpt-custom-preview')).toBe(
                false
            )

            // Partial overlay on a native built-in model keeps native capabilities
            const nativeModel =
                connected.models.find((m) => m.variants.length > 0) ?? connected.models[0]
            const renameNativeRes = await fetch(`${rt.baseUrl}/providers/openai/models`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({ id: nativeModel.id, name: 'Renamed Native Model' })
            })
            expect(renameNativeRes.status).toBe(200)
            const config = JSON.parse(readFileSync(join(tewioHome, 'models.json'), 'utf8'))
            expect(config.providers.openai.modelOverrides[nativeModel.id]).toEqual({
                name: 'Renamed Native Model'
            })
            expect(config.providers.openai.models ?? []).toEqual([])
            const renamedProvider = (await renameNativeRes.json()) as ProviderInfo
            const renamedNative = renamedProvider.models.find((m) => m.id === nativeModel.id)
            expect(renamedNative).toMatchObject({
                name: 'Renamed Native Model',
                variants: nativeModel.variants,
                input_modalities: nativeModel.input_modalities,
                context_limit: nativeModel.context_limit,
                is_custom: true
            })

            const unrenameNativeRes = await fetch(
                `${rt.baseUrl}/providers/openai/models?model_id=${encodeURIComponent(nativeModel.id)}`,
                { method: 'DELETE', headers: rt.authHeaders }
            )
            expect(unrenameNativeRes.status).toBe(200)
            const restoredProvider = (await unrenameNativeRes.json()) as ProviderInfo
            expect(restoredProvider.models.find((m) => m.id === nativeModel.id)).toMatchObject({
                name: nativeModel.name,
                is_custom: false
            })

            const firstModelId = connected.models[0].id
            const saveDefaultRes = await fetch(`${rt.baseUrl}/settings`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    default_model: { provider_id: 'openai', model_id: firstModelId },
                    skills: []
                })
            })
            expect(saveDefaultRes.status).toBe(200)
            const savedSettings = (await saveDefaultRes.json()) as LocalSettingsResponse
            expect(savedSettings.default_model).toEqual({
                provider_id: 'openai',
                model_id: firstModelId
            })
            expect(existsSync(join(tewioHome, 'settings.json'))).toBe(true)

            const rotateRes = await fetch(`${rt.baseUrl}/providers/openai/connect`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({ api_key: 'sk-openai-second' })
            })
            expect(rotateRes.status).toBe(200)
            const rotated = (await rotateRes.json()) as ProviderInfo
            expect(rotated.connected).toBe(true)

            const disconnectRes = await fetch(`${rt.baseUrl}/providers/openai/connect`, {
                method: 'DELETE',
                headers: rt.authHeaders
            })
            expect(disconnectRes.status).toBe(204)

            const settingsAfterDisconnect = (await (
                await fetch(`${rt.baseUrl}/settings`, { headers: rt.authHeaders })
            ).json()) as LocalSettingsResponse
            expect(settingsAfterDisconnect.default_model).toBeNull()
        } finally {
            await rt.close()
        }
    })

    it('discovers models from a compatible endpoint before/after saving (and across restart) and runs a session via tewio.db', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const workspace = makeTempDir('tewio-ws-')
        const fakeLlm = await startFakeOpenAiServer(
            [{ kind: 'text', chunks: ['Custom provider response!'] }],
            [
                {
                    id: 'company-coder',
                    name: 'Company Coder 32B',
                    context_length: 262144,
                    max_output_tokens: 32768
                },
                { id: 'company-fast', context_length: 65536 }
            ]
        )
        let rt = await startTestRuntime({ tewioHome })
        try {
            // 1. Discover models directly before saving
            const preRes = await fetch(`${rt.baseUrl}/providers/discover-models`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    base_url: fakeLlm.baseUrl,
                    api_protocol: 'openai-completions',
                    api_key: 'sk-discover-key'
                })
            })
            expect(preRes.status).toBe(200)
            const preModels = (await preRes.json()) as DiscoveredModel[]
            expect(preModels).toEqual([
                {
                    id: 'company-coder',
                    name: 'Company Coder 32B',
                    context_limit: 262144,
                    output_limit: 32768,
                    input_modalities: ['text']
                },
                {
                    id: 'company-fast',
                    name: null,
                    context_limit: 65536,
                    output_limit: null,
                    input_modalities: ['text']
                }
            ])
            expect(fakeLlm.requests[0].authorization).toBe('Bearer sk-discover-key')

            const putProviderRes = await fetch(`${rt.baseUrl}/providers/custom/company-gw`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    name: 'Company Gateway',
                    base_url: fakeLlm.baseUrl,
                    api_protocol: 'openai-completions',
                    api_key: 'sk-stored-gateway-key',
                    models: [
                        {
                            id: 'company-coder',
                            name: 'Company Coder 32B',
                            thinking_levels: ['low', 'medium', 'high'],
                            context_limit: 262144,
                            output_limit: 32768,
                            input_modalities: ['text']
                        },
                        { id: 'company-fast' }
                    ]
                })
            })
            expect(putProviderRes.status).toBe(200)
            const savedProvider = (await putProviderRes.json()) as ProviderInfo
            expect(savedProvider.source).toBe('custom')
            expect(savedProvider.has_api_key).toBe(true)

            const putSettingsRes = await fetch(`${rt.baseUrl}/settings`, {
                method: 'PUT',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    default_model: { provider_id: 'company-gw', model_id: 'company-coder' },
                    skills: []
                })
            })
            expect(putSettingsRes.status).toBe(200)

            // 3. Restart runtime to prove SQLite persistence & discovery across restarts
            await rt.close()
            rt = await startTestRuntime({ tewioHome })

            const postRes = await fetch(`${rt.baseUrl}/providers/discover-models`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({ custom_provider_id: 'company-gw' })
            })
            expect(postRes.status).toBe(200)
            expect(fakeLlm.requests[1].authorization).toBe('Bearer sk-stored-gateway-key')

            // Stored key must never be sent to a caller-supplied base_url
            const requestsBeforeHijack = fakeLlm.requests.length
            const hijackRes = await fetch(`${rt.baseUrl}/providers/discover-models`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    custom_provider_id: 'company-gw',
                    base_url: 'http://127.0.0.1:9/v1'
                })
            })
            expect(hijackRes.status).toBe(400)
            expect(fakeLlm.requests.length).toBe(requestsBeforeHijack)

            // 4. Start a session using default_model routed by Pi via tewio.db
            const startRes = await fetch(`${rt.baseUrl}/sessions/sess-custom-gw/start`, {
                method: 'POST',
                headers: rt.authHeaders,
                body: JSON.stringify({
                    prompt: 'Hello custom gateway',
                    workspace_dir: workspace,
                    thinking_level: 'high'
                })
            })
            expect(startRes.status).toBe(202)
            const events = await readSseEvents(
                `${rt.baseUrl}/sessions/sess-custom-gw/stream`,
                rt.authHeaders
            )
            expect(events[events.length - 1].event.type).toBe('session.execution.succeeded')
            const chatReq = fakeLlm.requests[2]
            expect(chatReq.authorization).toBe('Bearer sk-stored-gateway-key')
            expect(chatReq.body.model).toBe('company-coder')
            expect(chatReq.body.reasoning_effort).toBe('high')

            // 5. Delete custom provider and confirm default_model is cleared
            const delRes = await fetch(`${rt.baseUrl}/providers/custom/company-gw`, {
                method: 'DELETE',
                headers: rt.authHeaders
            })
            expect(delRes.status).toBe(204)
            const afterSettings = (await (
                await fetch(`${rt.baseUrl}/settings`, { headers: rt.authHeaders })
            ).json()) as LocalSettingsResponse
            expect(afterSettings.default_model).toBeNull()
        } finally {
            await rt.close()
            await fakeLlm.close()
        }
    })
})
