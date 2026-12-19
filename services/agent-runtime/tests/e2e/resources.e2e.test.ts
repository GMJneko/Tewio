import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
    CommandInfo,
    PluginCatalog,
    SessionMessage,
    SessionSnapshot
} from '@tewio/protocol'
import { describe, expect, it } from 'vitest'
import { startFakeOpenAiServer } from './fake-openai.ts'
import { makeTempDir, readSseEvents, startTestRuntime } from './runtime-fixture.ts'

describe('Commands and skills', () => {
    it('uses global and request skills in cloud mode without reading local preferences', async () => {
        const tewioHome = makeTempDir('tewio-home-')
        const workspace = makeTempDir('tewio-workspace-')
        const global = join(tewioHome, 'skills', 'global.md')
        const configured = join(tewioHome, 'configured.md')
        const requested = join(tewioHome, 'requested.md')
        mkdirSync(join(tewioHome, 'skills'))
        for (const [file, name] of [[global, 'global'], [configured, 'configured'], [requested, 'requested']]) {
            writeFileSync(file, `---\nname: ${name}\ndescription: Example\n---\nExample`)
        }
        writeFileSync(join(tewioHome, 'settings.json'), JSON.stringify({ skills: [configured] }))
        const rt = await startTestRuntime({ tewioHome, mode: 'cloud' })
        const fake = await startFakeOpenAiServer([])
        const headers = rt.authHeaders
        try {
            const skills = await fetch(`${rt.baseUrl}/skills`, { headers })
            expect(await skills.json()).toMatchObject([{ name: 'global', source: 'global' }])
            const commands = await fetch(`${rt.baseUrl}/commands`, { headers })
            const names = (await commands.json() as CommandInfo[]).map(({ name }) => name)
            expect(names).toContain('skill:global')
            expect(names).not.toContain('skill:configured')

            const url = `${rt.baseUrl}/sessions/cloud`
            const start = await fetch(`${url}/start`, {
                method: 'POST', headers,
                body: JSON.stringify({
                    prompt: 'hello', workspace_dir: workspace, skills: [requested],
                    endpoint: { model: 'chat', base_url: fake.baseUrl, api_key: 'test' }
                })
            })
            expect(start.status).toBe(202)
            await readSseEvents(`${url}/stream`, headers)
            const messages = JSON.stringify(fake.requests[0].body.messages)
            expect(messages).toContain(global)
            expect(messages).toContain(requested)
            expect(messages).not.toContain(configured)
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
        const execute = async (prompt: string) => {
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
            const greeting = await execute(invocation)
            expect(greeting.find(event => event.type === 'session.user.submitted')?.data)
                .toMatchObject({ text: invocation, commandSource: 'prompt' })
            expect(JSON.stringify(fake.requests[0].body.messages)).toContain('Hello Jane Doe, from Pi')
            await execute('/etc/hosts ' + 'data '.repeat(24000))
            expect(JSON.stringify(fake.requests[1].body.messages)).toContain('/etc/hosts data')
            expect(JSON.stringify(fake.requests[1].body.messages)).toContain('Hello Jane Doe, from Pi')
            const events = await execute('/compact keep-paths')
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

    it('loads selected Pi resources each execution and merges package skills per workspace', async () => {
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
        const execute = async (prompt = 'hello') => {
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
            await execute('/label new-title')
            expect(fake.requests).toHaveLength(0)
            const summary = await fetch(`${rt.baseUrl}/sessions/plugin-test`, { headers })
            expect(await summary.json()).toMatchObject({ title: 'new-title', status: 'idle' })
            expect(await skills(workspace)).toMatchObject([{ name: 'notes', source: 'workspace' }])
            expect(await skills(tewioHome)).toMatchObject([{ name: 'notes', source: 'package' }])
            await execute('/package-command sample')
            expect(JSON.stringify(fake.requests[0].body.messages)).toContain('Package sample')
            expect(JSON.stringify(fake.requests[0].body.messages)).toContain('hook-active')
            expect(JSON.stringify(fake.requests[0].body.messages)).toContain(join(source, 'notes.md'))
            expect(JSON.stringify(fake.requests[1].body.messages)).toContain('example-result')
            await execute('/ask sample')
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
            await execute()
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
            await execute()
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
})
