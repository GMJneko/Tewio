import { once } from 'node:events'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { startFakeOpenAiServer } from './fake-openai.ts'
import { makeTempDir, readSseEvents, startTestRuntime } from './runtime-fixture.ts'

type Runtime = Awaited<ReturnType<typeof startTestRuntime>>
function request(rt: Runtime, path = '', method = 'GET', body?: object) {
    return fetch(rt.baseUrl + '/mcp' + path, {
        method,
        headers: rt.authHeaders,
        body: body && JSON.stringify(body)
    })
}

async function ask(
    rt: Runtime,
    endpoint: string,
    workspace: string,
    id: string,
    onEvent?: Parameters<typeof readSseEvents>[2]
) {
    const url = rt.baseUrl + '/sessions/' + id
    const start = await fetch(url + '/start', {
        method: 'POST',
        headers: rt.authHeaders,
        body: JSON.stringify({
            prompt: 'read the example',
            workspace_dir: workspace,
            endpoint: { model: 'chat', base_url: endpoint, api_key: 'test' }
        })
    })
    expect(start.status).toBe(202)
    const events = await readSseEvents(url + '/stream', rt.authHeaders, onEvent)
    expect(events.at(-1)?.event.type).toBe('session.execution.succeeded')
    return events
}

// 一个真实的 stdio 子进程。日志验证探测只发现工具，会话确实调用，并等待进程退出。
const localServer = `
const fs = require('node:fs')
const log = value => fs.appendFileSync('calls', value + '\\n')
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
    const {id,method,params} = JSON.parse(line)
    if (id === undefined) return
    log(method)
    let result
    if (method === 'initialize') result = {
        protocolVersion:params.protocolVersion, capabilities:{tools:{}}, serverInfo:{name:'docs',version:'1'}
    }
    if (method === 'tools/list') result = {tools:[{
        name:'lookup', description:'Read a page', inputSchema:{type:'object',properties:{}}
    }]}
    if (method === 'tools/call') result = {content:[{type:'text',text:
        process.env.DOCS_KEY === 'local-private' && !process.env.RUNTIME_AUTH_TOKEN ? 'local-result' : 'wrong environment'
    }]}
    process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n')
}).on('close', () => log('closed'))
`

async function serveDocs() {
    const calls: string[] = []
    const tools = {
        list: async (): Promise<string[]> => ['lookup'],
        failure: 'none' as 'none' | 'http' | 'tool'
    }
    const server = createServer(async (req, res) => {
        if (req.method !== 'POST') {
            res.writeHead(405).end()
            return
        }
        let body = ''
        for await (const chunk of req) body += chunk
        const { id, method, params } = JSON.parse(body)
        calls.push(method)
        if (
            req.url === '/mcp/public'
                ? req.headers.authorization !== undefined || req.headers['x-api-key'] !== undefined
                : req.headers.authorization !== 'Bearer private-header' ||
                  req.headers['x-api-key'] !== 'secret'
        ) {
            res.writeHead(401).end('private-header')
            return
        }
        if (method === 'tools/call' && tools.failure === 'http') {
            res.writeHead(500).end('invalid credentials: ' + req.headers.authorization)
            return
        }
        if (id === undefined) {
            res.writeHead(202).end()
            return
        }
        const result =
            method === 'initialize'
                ? {
                      protocolVersion: params.protocolVersion,
                      capabilities: { tools: {} },
                      serverInfo: { name: 'docs', version: '1' }
                  }
                : method === 'tools/list'
                  ? {
                        tools: (await tools.list()).map((name) => ({
                            name,
                            inputSchema: { type: 'object', properties: {} }
                        }))
                    }
                  : tools.failure === 'tool'
                    ? {
                          isError: true,
                          content: [
                              {
                                  type: 'text',
                                  text: 'invalid credentials ' + req.headers.authorization
                              }
                          ]
                      }
                    : { content: [{ type: 'text', text: 'remote-result' }] }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result }))
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw Error('no endpoint')
    return { server, calls, tools, url: `http://127.0.0.1:${addr.port}/mcp` }
}

describe('MCP management and execution', () => {
    it('only exposes management on an authenticated local Runtime', async () => {
        for (const mode of ['local', 'cloud'] as const) {
            const rt = await startTestRuntime({
                mode,
                tewioHome: makeTempDir('mcp-auth-'),
                authToken: ''
            })
            try {
                for (const [method, path] of [
                    ['GET', ''],
                    ['POST', '/test'],
                    ['POST', ''],
                    ['PUT', '/id'],
                    ['DELETE', '/id']
                ]) {
                    const response = await fetch(rt.baseUrl + '/mcp' + path, { method })
                    expect(response.status).toBe(mode === 'cloud' ? 404 : 401)
                }
            } finally {
                await rt.close()
            }
        }
    })

    it('isolates projects, saves without connecting, tests drafts and uses the service after restart', async () => {
        const home = makeTempDir('mcp-home-')
        const a = makeTempDir('mcp-a-')
        const b = makeTempDir('mcp-b-')
        writeFileSync(join(a, 'server.cjs'), localServer)
        const log = join(a, 'calls')
        const config = {
            name: 'project-docs',
            type: 'stdio',
            enabled: true,
            workspace_dirs: [a],
            command: process.execPath,
            args: ['server.cjs'],
            cwd: null,
            env: { DOCS_KEY: 'local-private' }
        }
        const model = await startFakeOpenAiServer([
            { kind: 'text', chunks: ['other project'] },
            { kind: 'tool_call', callId: 'read', name: 'mcp__project_docs__lookup', arguments: {} },
            { kind: 'text', chunks: ['read'] },
            { kind: 'text', chunks: ['disabled'] }
        ])
        let rt = await startTestRuntime({ tewioHome: home })
        try {
            const response = await request(rt, '', 'POST', config)
            expect(response.status).toBe(201)
            const saved = (await response.json()) as { id: string; config: typeof config }
            expect(saved.config.env).toEqual({ DOCS_KEY: null })
            expect(await (await request(rt)).json()).toEqual([saved])
            expect(existsSync(log)).toBe(false)
            expect(
                (await request(rt, '', 'POST', { ...config, name: 'project_docs' })).status
            ).toBe(409)
            expect((await request(rt, '', 'POST', { ...config, workspace_dirs: [] })).status).toBe(
                422
            )
            expect(
                (await request(rt, '/test', 'POST', { id: saved.id, workspace_dir: b })).status
            ).toBe(400)
            const missing = await request(rt, '/test', 'POST', {
                id: saved.id,
                config: { ...saved.config, workspace_dirs: [join(home, 'missing-project')] }
            })
            expect(missing.status).toBe(400)
            expect(await missing.json()).toMatchObject({ error: { message: '测试项目目录不存在' } })
            expect(
                (
                    await request(rt, '/test', 'POST', {
                        id: saved.id,
                        config: { ...saved.config, command: 'other' },
                        workspace_dir: a
                    })
                ).status
            ).toBe(400)
            const test = await request(rt, '/test', 'POST', {
                id: saved.id,
                config: saved.config,
                workspace_dir: a
            })
            expect(await test.json()).toMatchObject({
                status: 'connected',
                workspace_dir: a,
                tools: [{ name: 'lookup', description: 'Read a page' }]
            })
            expect(readFileSync(log, 'utf8').trim().split('\n')).toEqual([
                'initialize',
                'tools/list',
                'closed'
            ])
            await rt.close()
            rt = await startTestRuntime({ tewioHome: home })
            await ask(rt, model.baseUrl, b, 'other')
            expect(JSON.stringify(model.requests[0].body.tools)).not.toContain('project_docs')
            const events = await ask(rt, model.baseUrl, a, 'main')
            expect(JSON.stringify(model.requests[1].body.tools)).toContain(
                'mcp__project_docs__lookup'
            )
            expect(JSON.stringify(events)).toContain('local-result')
            expect(JSON.stringify(events)).not.toContain('local-private')
            expect(JSON.stringify(model.requests[2].body.messages)).toContain('local-result')
            const path = '/' + saved.id
            expect(
                (await request(rt, path, 'PUT', { ...saved.config, enabled: false })).status
            ).toBe(200)
            await ask(rt, model.baseUrl, a, 'main')
            expect(JSON.stringify(model.requests[3].body.tools)).not.toContain('project_docs')
            expect(readFileSync(log, 'utf8').match(/initialize/g)).toHaveLength(2)
            const reenabled = { ...saved.config, workspace_dirs: [a, b] }
            expect((await request(rt, path, 'PUT', reenabled)).status).toBe(200)
            expect((await request(rt, '/test', 'POST', { id: saved.id })).status).toBe(400)
            await ask(rt, model.baseUrl, a, 'main')
            expect(JSON.stringify(model.requests.at(-1)?.body.tools)).toContain(
                'mcp__project_docs__lookup'
            )
            expect(readFileSync(log, 'utf8').match(/closed/g)).toHaveLength(3)
            expect((await request(rt, path, 'DELETE')).status).toBe(204)
            expect(await (await request(rt)).json()).toEqual([])
        } finally {
            await rt.close()
            await model.close()
        }
    })

    it('keeps the latest manual result separate from drafts and per-execution discovery', async () => {
        const home = makeTempDir('mcp-lists-')
        const rt = await startTestRuntime({ tewioHome: home })
        const { server, calls, tools, url } = await serveDocs()
        const model = await startFakeOpenAiServer([{ kind: 'text', chunks: ['ready'] }])
        const config = {
            name: 'public',
            type: 'http',
            url: url + '/public',
            headers: {},
            enabled: true,
            workspace_dirs: null
        }
        const started = Promise.withResolvers<void>()
        const slow = Promise.withResolvers<string[]>()
        try {
            const saved = (await (await request(rt, '', 'POST', config)).json()) as { id: string }
            const id = saved.id
            const list = async () =>
                ((await (await request(rt)).json()) as { last_test?: unknown }[])[0].last_test
            const refresh = async () => (await request(rt, '/test', 'POST', { id })).json()
            tools.list = () => {
                started.resolve()
                return slow.promise
            }
            const previous = refresh()
            await started.promise
            tools.list = async () => ['recent']
            const latest = await refresh()
            expect(latest).toMatchObject({ status: 'connected', tools: [{ name: 'recent' }] })
            slow.resolve(['old'])
            await previous
            expect(await list()).toEqual(latest)
            tools.list = async () => ['live']
            await ask(rt, model.baseUrl, home, 'public')
            expect(JSON.stringify(model.requests[0].body.tools)).toContain('mcp__public__live')
            expect(await list()).toEqual(latest)
            expect(calls.filter((method) => method === 'initialize')).toHaveLength(3)
            const draft = await request(rt, '/test', 'POST', { id, config: { ...config, url } })
            expect(await draft.json()).toMatchObject({ status: 'unauthorized', tools: [] })
            expect(await list()).toEqual(latest)
            tools.list = async () => []
            expect(await refresh()).toMatchObject({ status: 'connected', tools: [] })
            expect((await request(rt, '/' + id, 'PUT', { ...config, url })).status).toBe(200)
            expect(await list()).toBeUndefined()
            expect(await refresh()).toMatchObject({ status: 'unauthorized', tools: [] })
            expect(await list()).toMatchObject({ status: 'unauthorized', tools: [] })
        } finally {
            slow.resolve([])
            server.close()
            await rt.close()
            await model.close()
        }
    })

    it('pins MCP tools for queued turns and rechecks the scope on resume and both kinds of fork', async () => {
        const home = makeTempDir('mcp-turns-')
        const rt = await startTestRuntime({ tewioHome: home })
        const { server, url } = await serveDocs()
        const config = {
            name: 'docs',
            type: 'http',
            url: url + '/public',
            headers: {},
            enabled: true,
            workspace_dirs: null
        }
        const model = await startFakeOpenAiServer([
            {
                kind: 'tool_call',
                callId: 'pause',
                name: 'ask_user_question',
                arguments: { questions: [{ id: 'q', question: 'continue?' }] }
            },
            {
                kind: 'tool_call',
                callId: 'after-disable',
                name: 'mcp__docs__lookup',
                arguments: {}
            },
            { kind: 'text', chunks: ['done'] },
            { kind: 'text', chunks: ['queued'] }
        ])
        const source = rt.baseUrl + '/sessions/source'
        const headers = rt.authHeaders
        const post = (path: string, body: object) =>
            fetch(source + '/' + path, { method: 'POST', headers, body: JSON.stringify(body) })
        try {
            const saved = (await (await request(rt, '', 'POST', config)).json()) as { id: string }
            const events = await ask(rt, model.baseUrl, home, 'source', async ({ event }) => {
                if (event.type !== 'interaction.requested') return
                expect(
                    (await request(rt, '/' + saved.id, 'PUT', { ...config, enabled: false })).status
                ).toBe(200)
                for (const route of ['steer', 'follow-up'])
                    expect((await post(route, { message: route })).status).toBe(204)
                await post('interactions/' + event.data.interaction.id + '/cancel', {})
            })
            expect(JSON.stringify(events)).toContain('remote-result')
            expect(model.requests).toHaveLength(4)
            for (const req of model.requests)
                expect(JSON.stringify(req.body.tools)).toContain('mcp__docs__lookup')
            const snapshot = (await (await fetch(source + '/snapshot', { headers })).json()) as {
                messages: { id: string }[]
            }
            const ids = ['source']
            for (const kind of ['normal', 'ephemeral']) {
                const child = await post('fork', { kind, message_id: snapshot.messages.at(-1)!.id })
                expect(child.status).toBe(201)
                ids.push(((await child.json()) as { session_id: string }).session_id)
            }
            for (const id of ids) {
                await ask(rt, model.baseUrl, home, id)
                const body = model.requests.at(-1)!.body
                expect(JSON.stringify(body.tools)).not.toContain('mcp__docs__lookup')
                expect(JSON.stringify(body.messages)).toContain('remote-result')
            }
        } finally {
            server.close()
            await rt.close()
            await model.close()
        }
    })

    it('tests and invokes remote tools with static headers without exposing credentials', async () => {
        const home = makeTempDir('mcp-http-')
        const rt = await startTestRuntime({ tewioHome: home })
        const { server, calls, tools, url } = await serveDocs()
        const config = {
            name: 'docs',
            type: 'http',
            url,
            enabled: true,
            workspace_dirs: null,
            headers: { Authorization: 'Bearer private-header', 'X-API-Key': 'secret' }
        }
        const model = await startFakeOpenAiServer([
            { kind: 'tool_call', callId: 'remote', name: 'mcp__docs__lookup', arguments: {} },
            { kind: 'text', chunks: ['success'] },
            { kind: 'tool_call', callId: 'error', name: 'mcp__docs__lookup', arguments: {} },
            { kind: 'text', chunks: ['failed'] },
            { kind: 'tool_call', callId: 'tool-error', name: 'mcp__docs__lookup', arguments: {} },
            { kind: 'text', chunks: ['failed again'] }
        ])
        try {
            for (const url of ['invalid', 'ftp://localhost', 'https://user:pass@localhost/mcp']) {
                expect((await request(rt, '', 'POST', { ...config, url })).status).toBe(422)
            }
            const failed = await request(rt, '/test', 'POST', {
                config: { ...config, headers: {} }
            })
            expect(await failed.json()).toMatchObject({ status: 'unauthorized', tools: [] })
            expect(await (await request(rt)).json()).toEqual([])
            const draft = await request(rt, '/test', 'POST', {
                config: { ...config, workspace_dirs: [join(home, 'missing-project')] }
            })
            expect(await draft.json()).toMatchObject({
                status: 'connected',
                tools: [{ name: 'lookup' }]
            })
            expect(calls).not.toContain('tools/call')
            const saved = (await (await request(rt, '', 'POST', config)).json()) as {
                id: string
                config: typeof config
            }
            expect(JSON.stringify(saved)).not.toContain('private-header')
            expect(JSON.stringify(saved)).not.toContain('secret')
            const changed = { ...saved.config, url: config.url + '/different' }
            for (const result of [
                await request(rt, '/test', 'POST', { id: saved.id, config: changed }),
                await request(rt, '/' + saved.id, 'PUT', changed)
            ])
                expect(result.status).toBe(400)
            const events = await ask(rt, model.baseUrl, home, 'http')
            expect(JSON.stringify(model.requests[0].body.tools)).toContain('mcp__docs__lookup')
            expect(JSON.stringify(events)).toContain('remote-result')
            expect(calls.filter((m) => m === 'tools/call')).toHaveLength(1)
            for (const kind of ['http', 'tool'] as const) {
                tools.failure = kind
                const failure = await ask(rt, model.baseUrl, home, 'http')
                if (kind === 'http') expect(JSON.stringify(failure)).toContain('HTTP 500')
                expect(JSON.stringify(failure).includes('private-header')).toBe(false)
                expect(
                    JSON.stringify(model.requests.at(-1)?.body.messages).includes('private-header')
                ).toBe(false)
            }
            expect(calls.filter((m) => m === 'tools/call')).toHaveLength(3)
        } finally {
            server.close()
            await rt.close()
            await model.close()
        }
    })
})
