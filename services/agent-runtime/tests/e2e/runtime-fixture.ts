import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import type { ExtensionFactory } from '@earendil-works/pi-coding-agent'
import type { RuntimeEvent, RuntimeMode } from '@tewio/protocol'
import { afterEach, expect } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { createHttpApp } from '../../src/http/app.ts'
import { createRuntime } from '../../src/runtime.ts'

export const png = {
    mimeType: 'image/png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
}

/** 通过生产组装根在临时目录启动真实 Runtime，关闭时等待会话和 HTTP 服务退出。 */
export async function startTestRuntime(options: {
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
    if (!server.listening) await once(server, 'listening')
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

export async function readSseEvents(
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
export function makeTempDir(prefix: string): string {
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
