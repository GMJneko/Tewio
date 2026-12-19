import {
    LocalSettingsUpdateSchema,
    type LocalSettingsResponse,
    type ModelRef
} from '@tewio/protocol'
import type { SerialLock } from '../shared/async.ts'
import { InvalidInputError } from '../shared/errors.ts'
import type { SettingsStore } from '../storage/settings-store.ts'

function dedupeStrings(items: readonly string[]): string[] {
    return Array.from(new Set(items.map((s) => s.trim()).filter(Boolean)))
}

function hasField(raw: unknown, key: string): boolean {
    return typeof raw === 'object' && raw !== null && Object.hasOwn(raw, key)
}

/**
 * Tewio 本地偏好（~/.tewio/settings.json）：默认模型与 Skill 路径。
 * 仅在本地模式下组装，与供应商管理共用串行锁。
 */
export class SettingsService {
    constructor(
        private readonly store: SettingsStore,
        /** 与供应商配置变更共用的串行锁，避免并发写入互相覆盖。 */
        private readonly lock: SerialLock,
        private readonly isAvailable: (ref: ModelRef) => boolean
    ) {}

    public get(): LocalSettingsResponse {
        const { default_model, skills } = this.store.load()
        return { default_model, skills: [...skills] }
    }

    /** 校验并局部更新本地偏好配置，返回更新后的配置。未显式携带 default_model 或 skills 时保留既有配置。 */
    public update(rawUpdate: unknown): Promise<LocalSettingsResponse> {
        const parsed = LocalSettingsUpdateSchema.safeParse(rawUpdate)
        if (!parsed.success) {
            throw new InvalidInputError(parsed.error.issues.map((i) => i.message).join('; '))
        }
        const update = parsed.data
        return this.lock.run(() => {
            if (update.default_model && !this.isAvailable(update.default_model)) {
                throw new InvalidInputError('默认模型不可用，请检查模型与 API Key')
            }
            const existing = this.store.load()
            this.store.save({
                default_model: hasField(rawUpdate, 'default_model')
                    ? (update.default_model ?? null)
                    : existing.default_model,
                skills: hasField(rawUpdate, 'skills')
                    ? dedupeStrings(update.skills ?? [])
                    : existing.skills
            })
            return this.get()
        })
    }

    /**
     * 检查当前默认模型是否仍可用，不可用时将其清空（用于供应商/模型被删除后的同步）。
     * 调用方须已持有共享串行锁。
     */
    public clearUnavailableDefault(): void {
        const existing = this.store.load()
        if (existing.default_model && !this.isAvailable(existing.default_model)) {
            this.store.save({ ...existing, default_model: null })
        }
    }
}
