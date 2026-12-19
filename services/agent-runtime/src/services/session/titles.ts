import type { PiSession } from '../../engine/pi/session.ts'
import type { SessionStore } from '../../storage/session-store.ts'

interface TitleTask {
    initial: string
    controller?: AbortController
}

/** 管理首条输入的临时标题和异步改名。生成请求可以晚于该轮结束，手动改名始终优先。 */
export class SessionTitles {
    private readonly tasks = new Map<string, TitleTask>()

    constructor(private readonly store: SessionStore) {}

    prepare(sessionId: string, prompt: string): string {
        const text = prompt.replace(/\s+/g, ' ').trim()
        if (!text) return '图片'
        const initial = text.length > 80 ? `${text.slice(0, 77)}...` : text
        this.tasks.set(sessionId, { initial })
        return initial
    }

    pending(sessionId: string): boolean {
        return !!this.tasks.get(sessionId)?.controller
    }

    /** 启动失败、输入被扩展处理或提交前中止时，清掉本轮未触发的任务。 */
    finishExecution(sessionId: string): void {
        if (!this.pending(sessionId)) this.tasks.delete(sessionId)
    }

    cancel(sessionId: string): void {
        this.tasks.get(sessionId)?.controller?.abort()
        this.tasks.delete(sessionId)
    }

    cancelAll(): void {
        for (const id of this.tasks.keys()) this.cancel(id)
    }

    /** 仅在首条输入确实提交时触发，超时或模型失败时保留临时标题。 */
    async submitted(sessionId: string, session: PiSession, prompt: string): Promise<void> {
        const task = this.tasks.get(sessionId)
        if (!task || task.controller) return
        const controller = new AbortController()
        task.controller = controller
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
        try {
            const title = await session.generateTitle(prompt, signal)
            if (!signal.aborted) await this.store.rename(sessionId, title, task.initial)
        } catch (error) {
            if (!controller.signal.aborted) {
                const detail = error instanceof Error ? error.message : String(error)
                console.warn(
                    `Title generation failed for ${sessionId}: ${detail}; keeping initial title`
                )
            }
        } finally {
            // 删除后可能复用同一会话 ID，旧任务不能清除新任务。
            if (this.tasks.get(sessionId) === task) this.tasks.delete(sessionId)
        }
    }
}
