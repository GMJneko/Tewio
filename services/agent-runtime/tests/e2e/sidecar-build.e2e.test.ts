import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import {
    cpSync,
    existsSync,
    mkdtempSync,
    renameSync,
    rmSync,
    symlinkSync,
    writeFileSync
} from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'

/** 在隔离目录启动构建出的 Sidecar，验证脱离源码和开发依赖后仍能提供 Pi 服务。 */
async function checkSidecar(dir: string): Promise<void> {
    // 和用户 Plugin 一样从随包安装的 Pi SDK 注册并激活 codemode。
    const source = join(dir, 'enable-codemode.ts')
    writeFileSync(
        source,
        `
        import { accessSync } from 'node:fs'
        import { join } from 'node:path'
        import { createCodemodeExtension, getDocsPath, initTheme } from '@earendil-works/pi-coding-agent'
        export default function (pi) {
            accessSync(join(getDocsPath(), 'codemode.md'))
            initTheme('dark')
            createCodemodeExtension()(pi)
            pi.on('session_start', () => pi.setActiveTools([...pi.getActiveTools(), 'codemode']))
        }
    `
    )
    writeFileSync(join(dir, 'numbers.txt'), '137 211')
    writeFileSync(join(dir, 'plugins.json'), JSON.stringify([{ source, disabled: [] }]))
    const args = ['main.js', '--mode', 'local', '--host', '127.0.0.1', '--port', '0']
    const child = spawn(process.execPath, args, {
        cwd: dir,
        env: { ...process.env, TEWIO_HOME: dir, NODE_PATH: '', PI_PACKAGE_DIR: '' },
        stdio: ['ignore', 'pipe', 'inherit'],
        timeout: 10_000
    })
    const closed = once(child, 'close')
    try {
        for await (const line of createInterface({ input: child.stdout })) {
            const url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
            if (!url) continue
            const response = await fetch(`${url}/healthz`)
            expect(response.status).toBe(200)
            expect(await response.json()).toMatchObject({ status: 'ok', engine: 'pi-coding-agent' })
            await checkPiWorkers(url, dir)
            return
        }
        throw new Error('Sidecar exited before listening')
    } finally {
        child.kill()
        await closed
    }
}

// 2400 × 12 的灰度 PNG 超出 Pi 默认宽度，要求打包后的 Photon 实际解码并缩放。
async function checkPiWorkers(url: string, dir: string): Promise<void> {
    const data =
        'iVBORw0KGgoAAAANSUhEUgAACWAAAAAMCAAAAADDiNlAAAAAM0lEQVR4nO3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAnA3CMAAFSbM97AAAAAElFTkSuQmCC'
    let imageUrl: string | undefined
    let result: string | undefined
    const provider = createServer(async (req, res) => {
        let body = ''
        for await (const chunk of req) body += chunk
        const last = JSON.parse(body).messages.at(-1)
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        if (last.role === 'user') {
            imageUrl = last.content.find?.((part: { type: string }) => part.type === 'image_url')
                ?.image_url.url
            const call = {
                index: 0,
                id: 'calc',
                type: 'function',
                function: {
                    name: 'codemode',
                    arguments: JSON.stringify({
                        code: 'const input = await tools.read({path: "numbers.txt"}); return input.trim().split(" ").map(Number).reduce((a,b) => a+b)'
                    })
                }
            }
            const delta = { role: 'assistant', tool_calls: [call] }
            res.write(
                `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: 'tool_calls' }] })}\n\n`
            )
        } else {
            result = last.content
            res.write(
                'data: {"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n'
            )
        }
        res.end('data: [DONE]\n\n')
    })
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    try {
        const address = provider.address()
        if (!address || typeof address === 'string') throw new Error('No provider address')
        const response = await fetch(`${url}/sessions/photo/start`, {
            method: 'POST',
            body: JSON.stringify({
                workspace_dir: dir,
                prompt: '',
                images: [{ mimeType: 'image/png', data }],
                endpoint: {
                    base_url: `http://127.0.0.1:${address.port}/v1`,
                    api_key: 'test',
                    model: 'vision',
                    input_modalities: ['text', 'image']
                }
            })
        })
        expect(response.status, await response.text()).toBe(202)
        await (await fetch(`${url}/sessions/photo/stream`)).text()
        expect(imageUrl).toMatch(/^data:image\/(png|jpeg);base64,/)
        expect(imageUrl).not.toContain(data)
        expect(result).toMatch(/\b348\b/)
    } finally {
        provider.close()
    }
}

it('removes a stale Sidecar on rebuild failure and runs Pi image and codemode workers after repair', async () => {
    // 对副本注入构建故障，避免影响开发服务器正在监听的源码和产物。
    const root = mkdtempSync(join(tmpdir(), 'tewio-watch-'))
    const source = join(import.meta.dirname, '../..')
    const project = join(root, 'runtime')
    try {
        for (const item of ['src', 'scripts', 'package.json']) {
            cpSync(join(source, item), join(project, item), { recursive: true })
        }
        symlinkSync(join(source, 'node_modules'), join(project, 'node_modules'), 'junction')
        const script = pathToFileURL(join(project, 'scripts/build.ts'))
        const { watchRuntime }: typeof import('../../scripts/build.ts') = await import(script.href)
        const dispose = await watchRuntime()
        const entry = join(project, 'src/main.ts')
        const bundle = join(project, 'dist/main.js')
        try {
            expect(existsSync(bundle)).toBe(true)
            renameSync(entry, entry + '.bak')
            await expect.poll(() => existsSync(bundle), { timeout: 4000 }).toBe(false)
            renameSync(entry + '.bak', entry)
            await expect.poll(() => existsSync(bundle), { timeout: 4000 }).toBe(true)
        } finally {
            await dispose()
        }
        const packaged = join(root, 'packaged')
        renameSync(join(project, 'dist'), packaged)
        // 使用发布命令按锁文件离线安装生产依赖。只带走 node_modules，避免工作区依赖掩盖漏包。
        const deployment = join(root, 'deployment')
        execFileSync('pnpm', ['run', 'deploy:prod', '--offline', deployment], { cwd: source })
        renameSync(join(deployment, 'node_modules'), join(packaged, 'node_modules'))
        await checkSidecar(packaged)
    } finally {
        rmSync(root, { recursive: true, force: true })
    }
}, 60_000)
