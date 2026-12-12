import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { z } from 'zod'
import { CustomProviderInputSchema, ThinkingLevelSchema, InputModalitySchema } from '@tewio/protocol'
import { InvalidInputError, StateConflictError } from '../shared/errors.ts'
import { writeJsonFileAtomic } from './json-file.ts'
import type { TewioPaths } from './paths.ts'

// 各层都保留表单未覆盖的 Pi 字段，避免保存时丢失手写配置；apiKey 只允许写入 auth.json。
const modelFields = z
    .object({
        name: z.string().optional(),
        reasoning: z.boolean().optional(),
        thinkingLevelMap: z.partialRecord(ThinkingLevelSchema, z.string().nullable()).optional(),
        input: z.array(InputModalitySchema).optional(),
        contextWindow: z.number().positive().optional(),
        maxTokens: z.number().positive().optional(),
        baseUrl: CustomProviderInputSchema.shape.base_url.optional(),
        apiKey: z.never().optional()
    })
    .passthrough()

const providerFields = z
    .object({
        name: z.string().optional(),
        baseUrl: CustomProviderInputSchema.shape.base_url.optional(),
        api: z.string().optional(),
        apiKey: z.never().optional(),
        models: z.array(modelFields.extend({ id: z.string().min(1) })).optional(),
        modelOverrides: z.record(z.string(), modelFields).optional()
    })
    .passthrough()

const modelsSchema = z.object({ providers: z.record(z.string(), providerFields) }).passthrough()
const authSchema = z.record(
    z.string(),
    z.discriminatedUnion('type', [
        z.object({ type: z.literal('api_key'), key: z.string().trim().min(1) }).passthrough(),
        z.object({
                type: z.literal('oauth'),
                access: z.string(),
                refresh: z.string(),
                expires: z.number()
            })
            .passthrough()
    ])
)

export type ModelFields = z.infer<typeof modelFields>
export type ProviderFields = z.infer<typeof providerFields>
export interface ProviderCatalog {
    config: z.infer<typeof modelsSchema>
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
        const catalog = {
            config: parse(files.models, modelsSchema, { providers: {} }, 'models.json'),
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
            if (staged) writeJsonFileAtomic(staged, next.config)
            const prepared = await prepare(staged ?? modelsFile)
            // 异步校验期间用户仍可能修改文件，因此写入前需要复查。
            this.assertUnchanged()
            // 两个文件各自原子替换。若第二次写入失败，保留旧内存快照，等待用户重新加载。
            if (staged) renameSync(staged, modelsFile)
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
