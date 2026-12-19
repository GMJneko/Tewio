/** 编译 Runtime 和工作区协议，生产依赖保留原生 Node 模块解析。 */
import { hash } from 'node:crypto'
import { cpSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build, context, type BuildOptions, type Plugin } from 'esbuild'
import manifest from '../package.json' with { type: 'json' }

// 与 esbuild 的 onLoad 路径保持一致，包括经符号链接进入的工作区。
const runtimeDir = realpathSync(resolve(import.meta.dirname, '..'))
const outfile = join(runtimeDir, 'dist', 'main.js')
const skillsDir = join(runtimeDir, 'src', 'extensions', 'skills')
const distSkillsDir = join(runtimeDir, 'dist', 'skills')

/** 同步已注册的内置 Skill，并监听 esbuild 模块依赖图之外的文档和资源。 */
const builtinSkillsPlugin: Plugin = {
    name: 'tewio-builtin-skills',
    setup(builder) {
        const registry = join(skillsDir, 'index.ts')
        let names: readonly string[]
        builder.onLoad({ filter: /[/\\]skills[/\\]index\.ts$/ }, async ({ path }) => {
            if (path !== registry) return
            const contents = readFileSync(path)
            // 按内容区分注册表版本，避免 watch 期间反复读取 Node 缓存的旧名单。
            const url = pathToFileURL(path)
            url.search = hash('sha256', contents)
            const module: typeof import('../src/extensions/skills/index.ts') = await import(
                url.href
            )
            names = module.BUILTIN_SKILL_NAMES
            const watchFiles: string[] = []
            const watchDirs = [skillsDir]
            for (const name of names) {
                const dir = join(skillsDir, name)
                watchDirs.push(dir)
                for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
                    const paths = entry.isDirectory() ? watchDirs : watchFiles
                    paths.push(join(entry.parentPath, entry.name))
                }
            }
            return { contents, loader: 'ts', watchFiles, watchDirs }
        })
        builder.onEnd(({ errors }) => {
            if (errors.length) return
            rmSync(distSkillsDir, { recursive: true, force: true })
            for (const name of names) {
                cpSync(join(skillsDir, name), join(distSkillsDir, name), { recursive: true })
            }
        })
    }
}

const options = {
    entryPoints: [join(runtimeDir, 'src', 'main.ts')],
    outfile,
    bundle: true,
    external: Object.keys(manifest.dependencies),
    platform: 'node',
    format: 'esm',
    target: 'node24',
    plugins: [builtinSkillsPlugin]
} satisfies BuildOptions

/**
 * 启动 Runtime 增量构建，首次构建及资源同步成功后返回停止监听的函数。
 * 首次失败时释放 esbuild 上下文并抛错。后续构建只更新磁盘产物，重启 Sidecar 后生效。
 */
export async function watchRuntime(): Promise<() => Promise<void>> {
    let resolveReady!: () => void
    let rejectReady!: (error: Error) => void
    const ready = new Promise<void>((resolve, reject) => {
        resolveReady = resolve
        rejectReady = reject
    })
    const readiness: Plugin = {
        name: 'tewio-runtime-ready',
        setup(builder) {
            // watch() 只启动监听。最后一个 onEnd 才知道 bundle 和资源是否都已就绪。
            builder.onEnd(({ errors }) => {
                if (errors.length) {
                    rejectReady(new Error(errors[0].text))
                    // 运行中的 Sidecar 仍可工作，但重启时不能误用上次成功的旧产物。
                    rmSync(outfile, { force: true })
                    return
                }
                console.log('[agent-runtime] Built dist/main.js')
                resolveReady()
            })
        }
    }
    const watcher = await context({ ...options, plugins: [...options.plugins, readiness] })
    try {
        await watcher.watch()
        await ready
        return () => watcher.dispose()
    } catch (error) {
        await watcher.dispose()
        throw error
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    rmSync(join(runtimeDir, 'dist'), { recursive: true, force: true })
    rmSync(join(runtimeDir, 'out'), { recursive: true, force: true })
    await build(options)
}
