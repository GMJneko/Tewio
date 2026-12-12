import { ModelRefSchema, type ModelRef } from '@tewio/protocol'
import { z } from 'zod'
import { InvalidInputError } from '../shared/errors.ts'
import { readJsonFile, writeJsonFileAtomic } from './json-file.ts'

/** 持久化在 ~/.tewio/settings.json 中的 Tewio 专属本地偏好。 */
export interface StoredSettings {
    default_model: ModelRef | null
    skills: string[]
}

export const StoredSettingsSchema = z.object({
    default_model: ModelRefSchema.nullable().optional().default(null),
    skills: z.array(z.string().trim().min(1)).optional().default([])
})

function formatIssues(error: z.ZodError): string {
    return error.issues.map((i) => i.message).join('; ')
}

/** ~/.tewio/settings.json 的读写（纯文件 IO + 结构校验）。 */
export class SettingsStore {
    constructor(public readonly path: string) {}

    /** 读取设置；文件不存在时返回空配置。 */
    public load(): StoredSettings {
        const raw = readJsonFile(this.path)
        if (raw === undefined) return { default_model: null, skills: [] }
        const parsed = StoredSettingsSchema.safeParse(raw)
        if (!parsed.success) {
            throw new InvalidInputError(
                `Invalid settings in ${this.path}: ${formatIssues(parsed.error)}`
            )
        }
        return parsed.data
    }

    public save(settings: StoredSettings): void {
        const validated = StoredSettingsSchema.safeParse(settings)
        if (!validated.success) {
            throw new InvalidInputError(formatIssues(validated.error))
        }
        const { default_model, skills } = validated.data
        writeJsonFileAtomic(this.path, {
            default_model,
            ...(skills.length > 0 ? { skills } : {})
        })
    }
}
