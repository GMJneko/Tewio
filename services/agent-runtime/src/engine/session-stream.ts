import { randomUUID } from 'node:crypto'
import { StateConflictError } from '../shared/errors.ts'
import type { AgentEvent, RuntimeEvent } from '@tewio/protocol'

const MAX_BUFFERED_EVENTS = 4000
const MAX_IDLE_STREAMS = 16

export interface SessionStream {
    sessionId: string
    runId: string
    seq: number
    active: boolean
    events: RuntimeEvent[]
    waiters: Set<() => void>
    subscribers: number
}

/**
 * Bounded per-session live event buffer and multi-subscriber SSE fan-out.
 * Wraps normalized `AgentEvent` payloads with a monotonic `seq` for `Last-Event-ID` replay.
 */
export class SessionStreamHub {
    private readonly streams = new Map<string, SessionStream>()

    public create(sessionId: string): SessionStream {
        return {
            sessionId,
            runId: randomUUID(),
            seq: 0,
            active: true,
            events: [],
            waiters: new Set(),
            subscribers: 0
        }
    }

    public activate(stream: SessionStream): void {
        this.streams.set(stream.sessionId, stream)
    }

    public get(sessionId: string): SessionStream | undefined {
        return this.streams.get(sessionId)
    }

    public emit(stream: SessionStream, event: AgentEvent): RuntimeEvent {
        stream.seq += 1
        const wrapped: RuntimeEvent = {
            runId: stream.runId,
            seq: stream.seq,
            event
        }
        stream.events.push(wrapped)
        if (stream.events.length > MAX_BUFFERED_EVENTS) {
            stream.events.splice(0, stream.events.length - MAX_BUFFERED_EVENTS)
        }
        this.wakeWaiters(stream)
        return wrapped
    }

    public finish(stream: SessionStream): void {
        stream.active = false
        this.wakeWaiters(stream)
        this.pruneIdle()
    }

    public delete(sessionId: string): void {
        const stream = this.streams.get(sessionId)
        if (!stream) return
        stream.active = false
        this.streams.delete(sessionId)
        this.wakeWaiters(stream)
    }

    public validate(
        stream: SessionStream | undefined,
        runId: string | undefined,
        cursor: number
    ): asserts stream is SessionStream {
        if (
            !stream ||
            (cursor > 0 && !runId) ||
            (runId && stream.runId !== runId) ||
            cursor > stream.seq ||
            cursor < stream.seq - stream.events.length
        ) {
            throw new StateConflictError('Reload session snapshot', 'resync_required')
        }
    }

    public async *iterate(
        stream: SessionStream,
        afterSeq: number,
        signal?: AbortSignal
    ): AsyncGenerator<RuntimeEvent> {
        let cursor = afterSeq
        stream.subscribers += 1
        try {
            while (!signal?.aborted) {
                for (const ev of stream.events.slice(
                    Math.max(0, stream.events.length - (stream.seq - cursor))
                )) {
                    if (signal?.aborted) return
                    if (ev.seq !== cursor + 1) return
                    cursor = ev.seq
                    yield ev
                }
                if (cursor < stream.seq) continue
                if (!stream.active || this.streams.get(stream.sessionId) !== stream) {
                    return
                }
                await this.waitForUpdate(stream, signal)
            }
        } finally {
            stream.subscribers = Math.max(0, stream.subscribers - 1)
            if (!stream.active && stream.subscribers === 0) {
                this.pruneIdle()
            }
        }
    }

    private wakeWaiters(stream: SessionStream): void {
        const waiters = Array.from(stream.waiters)
        stream.waiters.clear()
        for (const wake of waiters) {
            wake()
        }
    }

    private waitForUpdate(stream: SessionStream, signal?: AbortSignal): Promise<void> {
        if (signal?.aborted || !stream.active) {
            return Promise.resolve()
        }
        return new Promise<void>((resolveWait) => {
            const onWake = (): void => {
                signal?.removeEventListener('abort', onAbort)
                resolveWait()
            }
            const onAbort = (): void => {
                stream.waiters.delete(onWake)
                resolveWait()
            }
            stream.waiters.add(onWake)
            signal?.addEventListener('abort', onAbort, { once: true })
        })
    }

    private pruneIdle(): void {
        const idleIds: string[] = []
        for (const [id, s] of this.streams) {
            if (!s.active && s.subscribers === 0 && s.waiters.size === 0) {
                idleIds.push(id)
            }
        }
        const overflow = idleIds.length - MAX_IDLE_STREAMS
        for (let i = 0; i < overflow; i += 1) {
            this.streams.delete(idleIds[i])
        }
    }
}
