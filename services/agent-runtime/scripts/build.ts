/**
 * 构建 `agent-runtime` 单文件入口 `dist/main.js` 并同步内置 Skill 目录。
 *
 * 将 `@earendil-works/pi-*` 的纯 JS 依赖打进单文件 bundle，
 * 使 Electron 内置 Node（`ELECTRON_RUN_AS_NODE=1`）能够零外部依赖快速冷启动。
 */
import { cpSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type Plugin } from 'esbuild'
import { BUILTIN_SKILL_NAMES } from '../src/extensions/skills/index.ts'

const runtimeDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outfile = join(runtimeDir, 'dist', 'main.js')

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

async function main(): Promise<void> {
    const startMs = performance.now()

    await build({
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
        plugins: [stubOptionalModulesPlugin]
    })

    const distSkillsDir = join(runtimeDir, 'dist', 'skills')
    rmSync(distSkillsDir, { recursive: true, force: true })
    if (BUILTIN_SKILL_NAMES.length > 0) {
        mkdirSync(distSkillsDir, { recursive: true })
        for (const name of BUILTIN_SKILL_NAMES) {
            cpSync(
                join(runtimeDir, 'src', 'extensions', 'skills', name),
                join(distSkillsDir, name),
                {
                    recursive: true
                }
            )
        }
    }

    const sizeMb = (statSync(outfile).size / 1024 / 1024).toFixed(2)
    console.log(
        `[agent-runtime] Built dist/main.js (${sizeMb} MB) in ${Math.round(performance.now() - startMs)} ms`
    )
}

await main()
