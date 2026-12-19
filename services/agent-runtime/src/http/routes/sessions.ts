import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import {
    ForkSessionRequestSchema,
    InteractionCancelRequestSchema,
    InteractionReplyRequestSchema,
    MessageControlRequestSchema,
    RenameSessionRequestSchema,
    StartSessionRequestSchema
} from '@tewio/protocol'
import type { SessionService } from '../../services/session/session-service.ts'
import {
    parseIntInRange,
    parseOptionalSeq,
    readJsonBody,
    readOptionalJsonBody
} from '../request.ts'

export function sessionRoutes(sessions: SessionService, options: { sseKeepaliveMs: number }): Hono {
    const app = new Hono()

    app.get('/', async (c) => {
        const workspaceDir = c.req.query('workspace_dir') ?? null
        const limit = parseIntInRange(c.req.query('limit'), 'limit', {
            min: 1,
            max: 200,
            fallback: 50
        })
        return c.json(await sessions.list({ workspaceDir, limit }))
    })

    app.get('/:sessionId', async (c) => c.json(await sessions.get(c.req.param('sessionId'))))

    app.patch('/:sessionId', async (c) => {
        const { title } = RenameSessionRequestSchema.parse(await readJsonBody(c))
        return c.json(await sessions.rename(c.req.param('sessionId'), title))
    })

    app.delete('/:sessionId', async (c) => {
        await sessions.delete(c.req.param('sessionId'))
        return c.body(null, 204)
    })

    app.post('/:sessionId/fork', async (c) => {
        const raw = await readOptionalJsonBody(c)
        const { message_id } = ForkSessionRequestSchema.parse(raw === undefined ? {} : raw)
        return c.json(await sessions.fork(c.req.param('sessionId'), message_id), 201)
    })

    app.get('/:sessionId/messages', async (c) =>
        c.json(await sessions.getMessages(c.req.param('sessionId')))
    )

    app.get('/:sessionId/snapshot', async (c) =>
        c.json(await sessions.snapshot(c.req.param('sessionId')))
    )

    app.get('/:sessionId/stream', async (c) => {
        const afterSeq =
            parseOptionalSeq(
                c.req.query('after_seq') ?? c.req.header('Last-Event-ID'),
                'after_seq'
            ) ?? 0
        const controller = new AbortController()
        const events = await sessions.subscribe(
            c.req.param('sessionId'),
            afterSeq,
            controller.signal,
            c.req.query('execution_id')
        )

        return streamSSE(c, async (sse) => {
            sse.onAbort(() => controller.abort())
            const keepalive = setInterval(() => {
                if (!controller.signal.aborted) {
                    void sse.write(': keepalive\n\n').catch(() => controller.abort())
                }
            }, options.sseKeepaliveMs)

            try {
                for await (const ev of events) {
                    if (controller.signal.aborted) break
                    await sse.writeSSE({
                        id: String(ev.seq),
                        event: ev.event.type,
                        data: JSON.stringify(ev)
                    })
                }
            } finally {
                clearInterval(keepalive)
            }
        })
    })

    app.post('/:sessionId/start', async (c) => {
        const body = StartSessionRequestSchema.parse(await readJsonBody(c))
        return c.json(await sessions.start(c.req.param('sessionId'), body), 202)
    })

    app.post('/:sessionId/steer', async (c) => {
        const body = MessageControlRequestSchema.parse(await readJsonBody(c))
        await sessions.steer(c.req.param('sessionId'), body)
        return c.body(null, 204)
    })

    app.post('/:sessionId/follow-up', async (c) => {
        const body = MessageControlRequestSchema.parse(await readJsonBody(c))
        await sessions.followUp(c.req.param('sessionId'), body)
        return c.body(null, 204)
    })

    app.post('/:sessionId/queue', async (c) => {
        const body = MessageControlRequestSchema.parse(await readJsonBody(c))
        await sessions.queue(c.req.param('sessionId'), body)
        return c.body(null, 204)
    })

    app.post('/:sessionId/queue/:messageId/steer', async (c) => {
        const { sessionId, messageId } = c.req.param()
        await sessions.steerPending(sessionId, messageId)
        return c.body(null, 204)
    })

    app.post('/:sessionId/queue/:messageId/withdraw', async (c) => {
        const { sessionId, messageId } = c.req.param()
        return c.json(await sessions.removePending(sessionId, messageId))
    })

    app.delete('/:sessionId/queue/:messageId', async (c) => {
        const { sessionId, messageId } = c.req.param()
        await sessions.removePending(sessionId, messageId)
        return c.body(null, 204)
    })

    app.post('/:sessionId/abort', async (c) => {
        await sessions.abort(c.req.param('sessionId'))
        return c.body(null, 204)
    })

    // --- Unified HITL Interaction (AskUserQuestion active; permission reserved) ---
    app.post('/:sessionId/interactions/:interactionId/reply', async (c) => {
        const body = InteractionReplyRequestSchema.parse(await readJsonBody(c))
        await sessions.replyInteraction(
            c.req.param('sessionId'),
            c.req.param('interactionId'),
            body
        )
        return c.body(null, 204)
    })

    app.post('/:sessionId/interactions/:interactionId/cancel', async (c) => {
        const raw = await readOptionalJsonBody(c)
        const body = raw !== undefined ? InteractionCancelRequestSchema.parse(raw) : undefined
        await sessions.cancelInteraction(
            c.req.param('sessionId'),
            c.req.param('interactionId'),
            body
        )
        return c.body(null, 204)
    })

    return app
}
