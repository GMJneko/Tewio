import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  main: {
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  preload: {
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'tewio:runtime',
        apply: 'serve',
        async configureServer(server) {
          if (process.env.TEWIO_RUNTIME_URL?.trim() || process.env.TEWIO_RUNTIME_ENTRY?.trim())
            return

          // electron-vite 等待开发服务器就绪后才启动 Electron，首次构建失败时直接终止启动。
          const script = resolve(__dirname, '../../services/agent-runtime/scripts/build.ts')
          const { watchRuntime } = await import(pathToFileURL(script).href)
          const dispose = await watchRuntime()
          server.httpServer?.once('close', dispose)
        }
      }
    ]
  }
})
