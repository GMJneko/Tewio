import { serve } from '@hono/node-server'
import { loadConfig } from './config.ts'
import { createHttpApp } from './http/app.ts'
import { createRuntime } from './runtime.ts'

async function main(): Promise<void> {
    const config = loadConfig()
    const runtime = createRuntime({ mode: config.mode, tewioHome: config.tewioHome })
    await runtime.start()

    const app = createHttpApp({ config, services: runtime.services })
    const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
        console.log(
            `[tewio-runtime] Listening on http://${config.host}:${info.port} (mode=${config.mode}, engine=pi-coding-agent)`
        )
    })

    let shuttingDown = false
    const handleShutdown = async (signal: string): Promise<void> => {
        if (shuttingDown) return
        shuttingDown = true
        console.log(`[tewio-runtime] Received ${signal}, shutting down...`)
        const closed = new Promise<void>((resolve) => server.close(() => resolve()))
        await runtime.shutdown()
        setTimeout(() => process.exit(0), 2000).unref()
        await closed
        process.exit(0)
    }

    process.on('SIGINT', () => void handleShutdown('SIGINT'))
    process.on('SIGTERM', () => void handleShutdown('SIGTERM'))
}

main().catch((err) => {
    console.error('[tewio-runtime] Fatal startup error:', err)
    process.exit(1)
})
