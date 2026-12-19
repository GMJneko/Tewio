import type { AgentSessionRuntime, SessionEntry } from '@earendil-works/pi-coding-agent'
import type { SessionStore, StoredSessionEntry } from '../../storage/session-store.ts'
import type { CommandInvocation } from './message-mapper.ts'

/** 将 Pi 会话树按追加顺序写入存储，维护消息 ID、原始命令和准备阶段取消时的分支边界。 */
export class PiSessionWriter {
    // Pi 事件与会话树条目共享消息对象，按对象关联实时 ID 和原始调用，避免相同文本的消息串号。
    private readonly identities = new WeakMap<object, { id: string; command?: CommandInvocation }>()
    // count 限制 SQLite 追加范围，leaf 决定关闭钩子写入的条目应该接在哪个父节点下。
    private discardedStart?: { count: number; leaf: string | null }
    private writes = Promise.resolve()
    private failure?: Error

    constructor(
        private readonly sessionId: string,
        private readonly runtime: AgentSessionRuntime,
        private readonly store: SessionStore,
        private committed: number,
        private readonly stopAgent: () => void
    ) {}

    private get manager() {
        return this.runtime.session.sessionManager
    }

    identify(item: object, id: string, command?: CommandInvocation): void {
        this.identities.set(item, { id, command })
    }

    private serialize = (entry: SessionEntry): StoredSessionEntry => {
        const identity = this.identities.get(entry.type === 'message' ? entry.message : entry)
        return {
            id: entry.id,
            type: entry.type,
            parentId: entry.parentId,
            timestamp: entry.timestamp,
            payload: JSON.stringify(
                identity?.command ? { ...entry, tewioCommand: identity.command } : entry
            ),
            messageId: identity?.id ?? null,
            title: entry.type === 'session_info' ? entry.name?.trim() : undefined
        }
    }

    async initialize(workspaceDir: string, title: string, existing: boolean): Promise<void> {
        const entries = this.manager.getEntries().slice(this.committed).map(this.serialize)
        if (!existing) {
            await this.store.create({
                sessionId: this.sessionId,
                workspaceDir,
                title,
                header: JSON.stringify(this.manager.getHeader()),
                entries
            })
        } else if (entries.length) {
            await this.store.appendEntries(this.sessionId, entries)
        }
        this.committed += entries.length
    }

    checkpoint(): void {
        // 在前一批提交后再取增量，避免相邻事件读到同一起点。只有成功写入才推进游标。
        this.writes = this.writes
            .then(async () => {
                const end = this.discardedStart?.count ?? this.manager.getEntryCount()
                if (this.failure || end === this.committed) return
                const entries = this.manager
                    .getEntries()
                    .slice(this.committed, end)
                    .map(this.serialize)
                await this.store.appendEntries(this.sessionId, entries)
                this.committed += entries.length
            })
            .catch((error) => {
                this.failure = new Error(`Session persistence failed: ${String(error)}`, {
                    cause: error
                })
                this.stopAgent()
            })
    }

    get discarding(): boolean {
        return !!this.discardedStart
    }

    discardStart(): void {
        this.discardedStart = {
            count: this.manager.getEntryCount(),
            leaf: this.manager.getLeafId()
        }
    }

    /** Pi 会话树只追加不删除。关闭钩子执行前回到原叶子，并让游标跳过已取消的输入。 */
    async restoreBranch(): Promise<void> {
        if (!this.discardedStart) return
        this.checkpoint()
        await this.writes
        const { leaf } = this.discardedStart
        if (leaf) this.manager.branch(leaf)
        else this.manager.resetLeaf()
        this.committed = this.manager.getEntryCount()
        this.discardedStart = undefined
    }

    /** 关闭钩子仍可追加条目，最后一次追加完成后向调用方报告任何写入失败。 */
    async flush(): Promise<void> {
        this.checkpoint()
        await this.writes
        if (this.failure) throw this.failure
    }
}
