import type { SessionKind } from '@tewio/protocol'
import { forkId } from '../../shared/session-kind.ts'
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { InvalidInputError, NotFoundError, StateConflictError } from '../../shared/errors.ts'
import type { StoredSessionEntries } from '../../storage/session-store.ts'
import { decodeSessionEntries, encodeSessionEntry } from './message-mapper.ts'

/**
 * 用独立的内存 SessionManager 提取到指定回复（含）或当前叶子的路径。
 * Pi 会原地替换会话头、重建标签和父子引用，必须从替换后的 manager 读取新会话。
 */
export function forkSession(
    workspaceDir: string,
    stored: StoredSessionEntries,
    kind: SessionKind,
    messageId?: string
) {
    const { entries, messageIds, commands } = decodeSessionEntries(stored.entries)
    const manager = SessionManager.inMemory(workspaceDir, undefined, [
        JSON.parse(stored.header),
        ...entries
    ])
    let leaf = manager.getLeafId()
    if (messageId !== undefined) {
        const target = entries.find((entry) => (messageIds.get(entry.id) ?? entry.id) === messageId)
        if (!target) {
            throw new NotFoundError('未找到指定的分支消息')
        }
        if (
            target.type !== 'message' ||
            target.message.role !== 'assistant' ||
            !['stop', 'length'].includes(target.message.stopReason) ||
            target.message.content.some((part) => part.type === 'toolCall')
        ) {
            throw new InvalidInputError('只能从已完成的助手回复创建分支')
        }
        leaf = target.id
    }
    if (!leaf) {
        throw new StateConflictError('会话尚无可复制的历史')
    }

    manager.createBranchedSession(leaf)
    const sessionId = forkId(manager.getSessionId(), kind)
    return {
        sessionId,
        header: JSON.stringify({ ...manager.getHeader(), id: sessionId }),
        entries: manager
            .getEntries()
            .map((entry) =>
                encodeSessionEntry(entry, messageIds.get(entry.id), commands.get(entry.id))
            )
    }
}
