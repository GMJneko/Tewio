import type { SessionStatus, SessionSummary } from '@tewio/protocol'

export type PersistedSessionStatus = Extract<SessionStatus, 'idle' | 'failed' | 'aborted'>
export interface SessionListOptions {
    workspaceDir?: string | null
    limit?: number
}

export interface StoredSessionEntry {
    id: string
    parentId: string | null
    type: string
    timestamp: string
    payload: string
    messageId: string | null
    title?: string
}

export interface StoredSessionEntries {
    header: string
    entries: StoredSessionEntry[]
}

export interface NewSessionRecord extends StoredSessionEntries {
    sessionId: string
    workspaceDir: string
    title: string
}

/** 会话持久化契约（异步）。engine 只通过类型引用它，具体实现由组装根注入。 */
export interface SessionStore {
    list(options?: SessionListOptions): Promise<SessionSummary[]>
    get(sessionId: string): Promise<SessionSummary | null>
    create(session: NewSessionRecord): Promise<void>
    loadEntries(sessionId: string): Promise<StoredSessionEntries>
    appendEntries(sessionId: string, entries: readonly StoredSessionEntry[]): Promise<void>
    /** 更新会话标题。指定 expectedTitle 时仅替换匹配的标题；会话不存在或标题已变更时返回 null。 */
    rename(sessionId: string, title: string, expectedTitle?: string): Promise<SessionSummary | null>
    updateStatus(sessionId: string, status: PersistedSessionStatus): Promise<void>
    delete(sessionId: string): Promise<boolean>
}
