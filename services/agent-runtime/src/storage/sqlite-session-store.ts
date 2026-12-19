import { resolve } from 'node:path'
import type { SessionKind, SessionSummary } from '@tewio/protocol'
import { sessionKind } from '../shared/session-kind.ts'
import { NotFoundError } from '../shared/errors.ts'
import type {
    NewSessionRecord,
    PersistedSessionStatus,
    SessionListOptions,
    SessionStore,
    StoredSessionEntries,
    StoredSessionEntry
} from './session-store.ts'
import type { TewioSqliteDb } from './sqlite-db.ts'

/** 按会话 ID 选择独立的 SQLite 数据库，普通列表只查持久库。 */
export class SqliteSessionStore implements SessionStore {
    constructor(private readonly databases: Record<SessionKind, TewioSqliteDb>) {}

    private database(sessionId: string): TewioSqliteDb {
        return this.databases[sessionKind(sessionId)]
    }

    async list(options: SessionListOptions = {}): Promise<SessionSummary[]> {
        const limit = Math.max(1, Math.min(200, options.limit ?? 50))
        const workspace = options.workspaceDir && resolve(options.workspaceDir)
        const query = this.databases.normal.db.prepare(
            "SELECT 'normal' AS kind, session_id, workspace_dir, title, status, created_at, updated_at FROM sessions " +
                (workspace ? 'WHERE workspace_dir = ? ' : '') +
                'ORDER BY updated_at DESC, rowid DESC LIMIT ?'
        )
        return query.all(
            ...(workspace ? [workspace, limit] : [limit])
        ) as unknown as SessionSummary[]
    }

    async get(sessionId: string): Promise<SessionSummary | null> {
        return (
            (this.database(sessionId).db
                .prepare(
                    'SELECT ? AS kind, session_id, workspace_dir, title, status, created_at, updated_at FROM sessions WHERE session_id = ?'
                )
                .get(sessionKind(sessionId), sessionId) as unknown as SessionSummary | undefined) ?? null
        )
    }

    async create(session: NewSessionRecord): Promise<void> {
        const now = new Date().toISOString()
        const sqlite = this.database(session.sessionId)
        sqlite.transaction(() => {
            sqlite.db
                .prepare(
                    'INSERT INTO sessions (session_id, workspace_dir, title, header_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
                )
                .run(
                    session.sessionId,
                    session.workspaceDir,
                    session.title,
                    session.header,
                    now,
                    now
                )
            // 创建时以新会话的标题和时间为准。分支继承的条目只属于历史。
            this.insert(session.sessionId, session.entries)
        })
    }

    async loadEntries(sessionId: string): Promise<StoredSessionEntries> {
        const { db } = this.database(sessionId)
        const row = db
            .prepare('SELECT header_json FROM sessions WHERE session_id = ?')
            .get(sessionId)
        if (!row) throw new NotFoundError('Session not found')
        const entries = db
            .prepare(
                `SELECT entry_id AS id, parent_id AS parentId, entry_type AS type, entry_json AS payload,
                    message_id AS messageId, created_at AS timestamp
             FROM session_entries WHERE session_id = ? ORDER BY seq`
            )
            .all(sessionId) as unknown as StoredSessionEntry[]
        return { header: String(row.header_json), entries }
    }

    async appendEntries(sessionId: string, entries: readonly StoredSessionEntry[]): Promise<void> {
        const sqlite = this.database(sessionId)
        sqlite.transaction(() => {
            const { title, updatedAt } = this.insert(sessionId, entries)
            if (updatedAt) {
                sqlite.db
                    .prepare('UPDATE sessions SET title = COALESCE(?, title), updated_at = ? WHERE session_id = ?')
                    .run(title, updatedAt, sessionId)
            }
        })
    }

    private insert(sessionId: string, entries: readonly StoredSessionEntry[]) {
        let title: string | null = null
        let updatedAt: string | undefined
        const statement = this.database(sessionId).db.prepare(
            `INSERT INTO session_entries (session_id, entry_id, parent_id, entry_type, entry_json, created_at, message_id)
             VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(session_id, entry_id) DO NOTHING`
        )
        for (const entry of entries) {
            const result = statement.run(
                sessionId,
                entry.id,
                entry.parentId,
                entry.type,
                entry.payload,
                entry.timestamp,
                entry.messageId
            )
            if (!result.changes) continue
            if (entry.title) title = entry.title
            updatedAt = entry.timestamp
        }
        return { title, updatedAt }
    }

    async rename(sessionId: string, title: string, expectedTitle?: string): Promise<SessionSummary | null> {
        // 在同一条 SQL 内比对并写入。改名不算会话活动，不更新 updated_at。
        const row = this.database(sessionId).db.prepare(
            `UPDATE sessions SET title = ? WHERE session_id = ? AND (? IS NULL OR title = ?)
             RETURNING ? AS kind, session_id, workspace_dir, title, status, created_at, updated_at`
        ).get(title, sessionId, expectedTitle ?? null, expectedTitle ?? null, sessionKind(sessionId))
        return (row as unknown as SessionSummary | undefined) ?? null
    }

    async updateStatus(sessionId: string, status: PersistedSessionStatus): Promise<void> {
        this.database(sessionId).db
            .prepare('UPDATE sessions SET status = ?, updated_at = ? WHERE session_id = ?')
            .run(status, new Date().toISOString(), sessionId)
    }

    async delete(sessionId: string): Promise<boolean> {
        return Boolean(
            this.database(sessionId).db.prepare('DELETE FROM sessions WHERE session_id = ?').run(sessionId)
                .changes
        )
    }
}
