import type { SessionKind } from '@tewio/protocol'

// 保留临时 ID 的命名空间。Runtime 重启后，过期的续聊请求也不能在磁盘上创建同名会话。
const EPHEMERAL_PREFIX = 'ephemeral.'

export function sessionKind(id: string): SessionKind {
    return id.startsWith(EPHEMERAL_PREFIX) ? 'ephemeral' : 'normal'
}

export function forkId(id: string, kind: SessionKind): string {
    return kind === 'ephemeral' ? EPHEMERAL_PREFIX + id : id
}
