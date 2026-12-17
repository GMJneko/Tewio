import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, existsSync, mkdtempSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'

/** 在隔离目录启动构建出的 Sidecar，验证脱离源码和 node_modules 后仍能提供 Pi 服务。 */
async function checkSidecar(dir: string): Promise<void> {
    const args = ['main.js', '--mode', 'local', '--host', '127.0.0.1', '--port', '0']
    const child = spawn(process.execPath, args, {
        cwd: dir,
        env: { ...process.env, TEWIO_HOME: dir, NODE_PATH: '' },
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
            return
        }
        throw new Error('Sidecar exited before listening')
    } finally {
        child.kill()
        await closed
    }
}

it('removes a stale Sidecar on rebuild failure and publishes a runnable bundle after repair', async () => {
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
        await checkSidecar(packaged)
    } finally {
        rmSync(root, { recursive: true, force: true })
    }
})
