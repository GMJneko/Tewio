import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import type { CommandInfo, PluginCatalog } from '@tewio/protocol'
import { describe, expect, it, vi } from 'vitest'
import { startFakeOpenAiServer } from './fake-openai.ts'
import { makeTempDir, readSseEvents, startTestRuntime } from './runtime-fixture.ts'

describe('Plugin management', () => {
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
})
