import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { z } from 'zod'
import type { Api, Model } from '@earendil-works/pi-ai'
import { CustomProviderInputSchema } from '@tewio/protocol'
import { InvalidInputError, StateConflictError } from '../shared/errors.ts'
import { writeJsonFileAtomic } from './json-file.ts'
import type { TewioPaths } from './paths.ts'

// 只约束 Tewio 的地址和密钥策略；其他字段原样交给 Pi 校验，编辑时保留手写配置。
const endpointPolicy = z.looseObject({
    baseUrl: CustomProviderInputSchema.shape.base_url.optional(),
    apiKey: z.never().optional()
})
const providerPolicy = endpointPolicy.extend({
    models: z.array(endpointPolicy).optional(),
    modelOverrides: z.record(z.string(), endpointPolicy).optional()
})
const modelsSchema = z.looseObject({ providers: z.record(z.string(), providerPolicy) })
const authSchema = z.record(
    z.string(),
    z.discriminatedUnion('type', [
        z.looseObject({ type: z.literal('api_key'), key: z.string().trim().min(1) }),
        z.looseObject({
            type: z.literal('oauth'),
            access: z.string(),
            refresh: z.string(),
            expires: z.number()
        })
    ])
)

export type ModelFields = Partial<Pick<Model<Api>,
    'name' | 'reasoning' | 'thinkingLevelMap' | 'input' | 'contextWindow' | 'maxTokens'
>>
export interface ProviderFields {
    name?: string
    baseUrl?: string
    api?: string
    models?: (ModelFields & { id: string })[]
    modelOverrides?: Record<string, ModelFields>
}
export interface ProviderCatalog {
    config: { providers: Record<string, ProviderFields> }
    auth: z.infer<typeof authSchema>
}

function read(path: string): string | undefined {
    return existsSync(path) ? readFileSync(path, 'utf8') : undefined
}

function parse<T>(text: string | undefined, schema: z.ZodType<T>, fallback: T, file: string): T {
    if (text === undefined) return fallback
    try {
        return schema.parse(JSON.parse(text))
    } catch {
        throw new InvalidInputError(
            `${file} 配置无效，请检查 JSON 格式及字段，密钥只能保存在 auth.json`
        )
    }
}

/** models.json 与 auth.json 的读写，并检测加载后被手动编辑造成的冲突。 */
export class ModelsStore {
    private loaded?: { models?: string; auth?: string }
    private current!: ProviderCatalog

    constructor(private readonly paths: TewioPaths) {}

    private files() {
        return { models: read(this.paths.modelsFile), auth: read(this.paths.authFile) }
    }

    private assertUnchanged(expected = this.loaded): void {
        // 串行锁只约束 Runtime 内的写入。比较原文，连外部编辑器的格式调整也留给用户确认。
        const files = this.files()
        if (!expected || files.models !== expected.models || files.auth !== expected.auth) {
            throw new StateConflictError('模型配置或凭据已被外部修改，请重新加载后再保存')
        }
    }

    snapshot(): ProviderCatalog {
        return structuredClone(this.current)
    }

    async reload<T>(prepare: (catalog: ProviderCatalog, path: string) => Promise<T>): Promise<T> {
        const files = this.files()
        const catalog: ProviderCatalog = {
            config: parse(files.models, modelsSchema, { providers: {} }, 'models.json') as ProviderCatalog['config'],
            auth: parse(files.auth, authSchema, {}, 'auth.json')
        }
        const prepared = await prepare(catalog, this.paths.modelsFile)
        this.assertUnchanged(files)
        this.current = catalog
        this.loaded = files
        return prepared
    }

    async save<T>(next: ProviderCatalog, prepare: (path: string) => Promise<T>): Promise<T> {
        this.assertUnchanged()
        const { modelsFile, authFile } = this.paths
        const changed = JSON.stringify(next.config) !== JSON.stringify(this.current.config)
        const staged = changed ? `${modelsFile}.${randomUUID()}.tmp` : undefined
        try {
            // Pi 按路径加载配置，先让它验证同目录的候选文件，再替换正式文件。
            if (staged) {
                writeJsonFileAtomic(staged, next.config)
                await prepare(staged)
                this.assertUnchanged()
                renameSync(staged, modelsFile)
            }
            // Pi 刷新时会重新读取创建时的路径，不能发布引用已移走的候选文件的 Runtime。
            const files = this.files()
            const prepared = await prepare(modelsFile)
            this.assertUnchanged(files)
            // 两个文件各自原子替换。若第二次写入失败，保留旧内存快照，等待用户重新加载。
            if (JSON.stringify(next.auth) !== JSON.stringify(this.current.auth)) {
                writeJsonFileAtomic(authFile, next.auth)
            }
            this.current = next
            this.loaded = this.files()
            return prepared
        } finally {
            if (staged) {
                rmSync(staged, { force: true })
            }
        }
    }
}
