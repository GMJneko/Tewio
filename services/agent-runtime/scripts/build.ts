/**
 * 构建 `agent-runtime` 单文件入口 `dist/main.js` 并同步内置 Skill 目录。
 *
 * 将 `@earendil-works/pi-*` 的纯 JS 依赖打进单文件 bundle，
 * 使 Electron 内置 Node（`ELECTRON_RUN_AS_NODE=1`）能够零外部依赖快速冷启动。
 */
import { hash } from 'node:crypto'
import { cpSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build, context, type BuildOptions, type Plugin } from 'esbuild'

const runtimeDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outfile = join(runtimeDir, 'dist', 'main.js')
const skillsDir = join(runtimeDir, 'src', 'extensions', 'skills')
const distSkillsDir = join(runtimeDir, 'dist', 'skills')

/**
 * Modules that are Bun-only, optional native/WASM addons (photon-node image resizer,
 * quickjs-wasi codemode sandbox, koffi), or TUI-only optional peers.
 * Stubbed as lazy CJS proxies so esbuild can inline Pi's pure-JS ESM graph cleanly.
 */
const STUBBED_OPTIONAL_MODULES =
    /^(bun|bun:.*|@silvia-odwyer\/photon-node|quickjs-wasi|koffi|@mariozechner\/clipboard|@mariozechner\/clipboard-.*)$/

const ESM_REQUIRE_BANNER = [
    "import { createRequire as __tewioCreateRequire } from 'node:module';",
    'const require = __tewioCreateRequire(import.meta.url);'
].join('\n')

const OPTIONAL_STUB_SOURCE = `
module.exports = new Proxy({}, {
    get(_target, key) {
        if (key === '__esModule') return false
        return undefined
    }
})
`.trim()

const stubOptionalModulesPlugin: Plugin = {
    name: 'tewio-stub-optional-modules',
    setup(buildCtx) {
        buildCtx.onResolve({ filter: STUBBED_OPTIONAL_MODULES }, (args) => ({
            path: args.path,
            namespace: 'tewio-optional-stub'
        }))
        buildCtx.onLoad({ filter: /.*/, namespace: 'tewio-optional-stub' }, () => ({
            contents: OPTIONAL_STUB_SOURCE,
            loader: 'js'
        }))
    }
}

/** 同步已注册的内置 Skill，并让 esbuild 监听模块依赖图之外的文档和资源。 */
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
            const module: typeof import('../src/extensions/skills/index.ts') = await import(url.href)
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
    absWorkingDir: runtimeDir,
    bundle: true,
    platform: 'node',
    // 打包后没有独立的 Pi node_modules，需让 Jiti 从内嵌模块解析 TypeScript Plugin 引用的 SDK。
    define: { PI_BUNDLED_NODE: 'true' },
    format: 'esm',
    target: 'node24',
    mainFields: ['module', 'main'],
    minify: true,
    outfile,
    banner: {
        js: ESM_REQUIRE_BANNER
    },
    external: ['fsevents', 'lightningcss', 'esbuild'],
    plugins: [stubOptionalModulesPlugin, builtinSkillsPlugin]
} satisfies BuildOptions

/**
 * 启动 Runtime 增量构建，首次构建及 Skill 同步成功后返回停止监听的函数。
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
            // watch() 只启动监听。最后一个 onEnd 才知道 bundle 和 Skill 是否都已就绪。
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
    const startMs = performance.now()
    await build(options)
    const sizeMb = (statSync(outfile).size / 1024 / 1024).toFixed(2)
    console.log(
        `[agent-runtime] Built dist/main.js (${sizeMb} MB) in ${Math.round(performance.now() - startMs)} ms`
    )
}
