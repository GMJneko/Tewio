import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sessions (
    session_id    TEXT PRIMARY KEY,
    workspace_dir TEXT NOT NULL,
    title         TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'idle',
    header_json   TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_sessions_workspace ON sessions(workspace_dir, updated_at DESC);

CREATE TABLE IF NOT EXISTS session_entries (
    seq         INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES sessions(session_id) ON DELETE CASCADE,
    entry_id    TEXT NOT NULL,
    message_id  TEXT,
    parent_id   TEXT,
    entry_type  TEXT NOT NULL,
    entry_json  TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    UNIQUE(session_id, entry_id)
);
CREATE INDEX IF NOT EXISTS idx_session_entries_session_seq ON session_entries(session_id, seq);

`

/**
 * 统一的 Node 内置 SQLite（`node:sqlite`）数据库封装：
 * 承载 sessions / session_entries 两张表。
 */
export class TewioSqliteDb {
    public readonly db: DatabaseSync
    private closed = false

    constructor(public readonly path: string) {
        if (path !== ':memory:') {
            mkdirSync(dirname(path), { recursive: true })
        }
        this.db = new DatabaseSync(path)
        this.db.exec('PRAGMA foreign_keys = ON;')
        this.db.exec('PRAGMA busy_timeout = 5000;')
        if (path !== ':memory:') {
            this.db.exec('PRAGMA journal_mode = WAL;')
            this.db.exec('PRAGMA synchronous = NORMAL;')
        }
        this.db.exec(SCHEMA_SQL)
    }

    public transaction<T>(fn: () => T): T {
        this.db.exec('BEGIN IMMEDIATE')
        try {
            const result = fn()
            this.db.exec('COMMIT')
            return result
        } catch (err) {
            try {
                this.db.exec('ROLLBACK')
            } catch {
                // Ignore rollback failure when transaction is no longer active
            }
            throw err
        }
    }

    public close(): void {
        if (this.closed) return
        this.closed = true
        this.db.close()
    }
}
