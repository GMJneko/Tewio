import { randomUUID } from 'node:crypto'
import type { ToolDefinition } from '@earendil-works/pi-coding-agent'
import { arr, bool, obj, oneOf, opt, str, type Static } from '@earendil-works/pi-schema'
import type { AskUserQuestionItem, QuestionInteractionRequest } from '@tewio/protocol'
import type { InteractionRequester } from '../../shared/interaction.ts'

const AskUserQuestionOptionParamSchema = obj({
    value: opt(str({ description: 'Machine-readable option value (defaults to label)' })),
    label: str({ description: 'Short human-readable option label' }),
    description: opt(str({ description: 'Optional explanation for this option' }))
})

const AskUserQuestionItemParamSchema = obj({
    id: str({ description: 'Unique question identifier used as the key in the returned answers' }),
    header: opt(str({ description: 'Optional short section header' })),
    question: str({ description: 'Clear question shown to the user' }),
    type: opt(
        oneOf(['single_select', 'multi_select', 'text', 'boolean'], {
            description: 'Question input type (defaults to single_select when options are given, otherwise text)'
        })
    ),
    options: opt(
        arr(AskUserQuestionOptionParamSchema, {
            description: 'Choices for single_select or multi_select questions'
        })
    ),
    allow_custom: opt(
        bool({
            description: 'Whether the user may type a custom answer in addition to options (default true)'
        })
    )
})

const AskUserQuestionParamsSchema = obj({
    title: opt(str({ description: 'Optional card title summarizing the prompt' })),
    questions: arr(AskUserQuestionItemParamSchema, {
        description: 'One or more structured questions for the user to answer'
    })
})

type AskUserQuestionParams = Static<typeof AskUserQuestionParamsSchema>

function normalizeQuestions(raw: AskUserQuestionParams['questions']): AskUserQuestionItem[] {
    return raw
        .filter((q) => q.id.trim().length > 0 && q.question.trim().length > 0)
        .map((q) => {
            const options = (q.options ?? [])
                .filter((o) => o.label.trim().length > 0)
                .map((o) => ({
                    value: o.value?.trim() || o.label.trim(),
                    label: o.label.trim(),
                    ...(o.description?.trim() ? { description: o.description.trim() } : {})
                }))
            const inferredType = q.type ?? (options.length > 0 ? 'single_select' : 'text')
            return {
                id: q.id.trim(),
                ...(q.header?.trim() ? { header: q.header.trim() } : {}),
                question: q.question.trim(),
                type: inferredType,
                options,
                allow_custom: q.allow_custom ?? true
            }
        })
}

/**
 * 内置 HITL 工具 `ask_user_question`：
 * 暂停当前工具调用并通过 `InteractionGate` 向前端发送 `interaction.requested`（`kind: 'question'`），
 * 等待用户提交答案或取消后将结果返回给模型继续推理。
 */
export function createAskUserQuestionTool(
    gate: InteractionRequester,
    sessionId: string
): ToolDefinition<any> {
    return {
        name: 'ask_user_question',
        label: 'Ask User Question',
        description:
            'Ask the user one or more structured clarifying questions when requirements are ambiguous or a decision is needed before proceeding.',
        promptSnippet:
            'ask_user_question: Ask the user structured questions (single_select, multi_select, text, or boolean) and wait for their reply.',
        parameters: AskUserQuestionParamsSchema as any,
        async execute(_toolCallId, params: AskUserQuestionParams, signal) {
            const questions = normalizeQuestions(params.questions ?? [])
            if (questions.length === 0) {
                return {
                    content: [{ type: 'text', text: 'Error: at least one valid question is required.' }],
                    details: undefined,
                    isError: true
                }
            }

            const req: QuestionInteractionRequest = {
                id: `int_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
                session_id: sessionId,
                kind: 'question',
                ...(params.title?.trim() ? { title: params.title.trim() } : {}),
                questions
            }

            const outcome = await gate.request(req, signal)
            if (outcome.status === 'cancelled') {
                const reason = outcome.reason ? `: ${outcome.reason}` : ''
                return {
                    content: [
                        {
                            type: 'text',
                            text: `User skipped or cancelled the question${reason}.`
                        }
                    ],
                    details: { interactionId: req.id, cancelled: true, reason: outcome.reason }
                }
            }

            const answers = outcome.reply.kind === 'question' ? outcome.reply.answers : {}
            return {
                content: [
                    {
                        type: 'text',
                        text: JSON.stringify({ answers }, null, 2)
                    }
                ],
                details: { interactionId: req.id, answers }
            }
        }
    }
}
