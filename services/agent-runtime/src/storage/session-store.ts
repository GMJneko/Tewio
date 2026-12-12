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

export interface SessionStore {
    list(options?: SessionListOptions): Promise<SessionSummary[]>
    get(sessionId: string): Promise<SessionSummary | null>
    create(session: NewSessionRecord): Promise<void>
    loadEntries(sessionId: string): Promise<StoredSessionEntries>
    appendEntries(sessionId: string, entries: readonly StoredSessionEntry[]): Promise<void>
    updateStatus(sessionId: string, status: PersistedSessionStatus): Promise<void>
    delete(sessionId: string): Promise<boolean>
}
