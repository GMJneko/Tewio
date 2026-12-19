import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'

interface RecordedLlmRequest {
    url: string
    authorization: string | null
    body: {
        model?: string
        messages?: Array<{ role: string; content: unknown }>
        tools?: unknown[]
        reasoning_effort?: string
    }
}

export type ScriptedResponse =
    | {
          kind: 'text'
          chunks: string[]
          thinking?: string
          inputTokens?: number
          holdOpen?: boolean
      }
    | {
          kind: 'tool_call'
          callId: string
          name: string
          arguments: Record<string, unknown>
      }
    | {
          kind: 'error'
          status: number
          body: string
      }

/** 在本地模拟模型服务，分别记录对话请求和后台标题请求。 */
export async function startFakeOpenAiServer(
    script: ScriptedResponse[],
    advertisedModels?: Array<{
        id: string
        name?: string
        context_length?: number
        max_output_tokens?: number
    }>,
    titleResponse: ScriptedResponse | Promise<ScriptedResponse> = { kind: 'text', chunks: ['测试标题'] }
): Promise<{
    baseUrl: string
    requests: RecordedLlmRequest[]
    titleRequests: RecordedLlmRequest[]
    close: () => Promise<void>
}> {
    const requests: RecordedLlmRequest[] = []
    const titleRequests: RecordedLlmRequest[] = []
    let turnIndex = 0

    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
        const chunks: Buffer[] = []
        req.on('data', (chunk: Buffer) => chunks.push(chunk))
        req.on('end', async () => {
            const raw = Buffer.concat(chunks).toString('utf-8')
            const body = raw ? JSON.parse(raw) : {}
            // Pi 的历史压缩同样可能只发两条消息且不带工具，标题请求不能消耗主对话的响应脚本。
            const isTitle = JSON.stringify(body.messages?.[0]?.content ?? '').includes('会话标题')
            const recorded = isTitle ? titleRequests : requests
            recorded.push({
                url: req.url ?? '',
                authorization: req.headers.authorization ?? null,
                body
            })

            if (req.method === 'GET' && req.url?.endsWith('/models')) {
                res.writeHead(200, { 'Content-Type': 'application/json' })
                res.end(
                    JSON.stringify({
                        object: 'list',
                        data: advertisedModels ?? [
                            {
                                id: 'qwen-coder',
                                name: 'Qwen Coder',
                                context_length: 131072,
                                max_output_tokens: 16384
                            },
                            { id: 'deepseek-r1', context_length: 200000 }
                        ]
                    })
                )
                return
            }

            const step = isTitle ? await titleResponse : script[turnIndex++] ?? { kind: 'text', chunks: ['Done.'] }

            if (step.kind === 'error') {
                res.writeHead(step.status, { 'Content-Type': 'application/json' })
                res.end(step.body)
                return
            }

            res.writeHead(200, {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                Connection: 'keep-alive'
            })

            const writeSse = (payload: unknown): void => {
                res.write(`data: ${JSON.stringify(payload)}\n\n`)
            }

            if (step.kind === 'text') {
                if (step.thinking) {
                    writeSse({
                        id: 'chatcmpl-test',
                        object: 'chat.completion.chunk',
                        created: 1700000000,
                        model: body.model ?? 'test-model',
                        choices: [
                            {
                                index: 0,
                                delta: { role: 'assistant', reasoning_content: step.thinking },
                                finish_reason: null
                            }
                        ]
                    })
                }
                for (const textChunk of step.chunks) {
                    writeSse({
                        id: 'chatcmpl-test',
                        object: 'chat.completion.chunk',
                        created: 1700000000,
                        model: body.model ?? 'test-model',
                        choices: [
                            {
                                index: 0,
                                delta: { role: 'assistant', content: textChunk },
                                finish_reason: null
                            }
                        ]
                    })
                }
                if (step.holdOpen) return
                writeSse({
                    id: 'chatcmpl-test',
                    object: 'chat.completion.chunk',
                    created: 1700000000,
                    model: body.model ?? 'test-model',
                    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
                    usage: {
                        prompt_tokens: step.inputTokens ?? 25,
                        completion_tokens: 10,
                        total_tokens: (step.inputTokens ?? 25) + 10
                    }
                })
                res.write('data: [DONE]\n\n')
                res.end()
                return
            }

            if (step.kind === 'tool_call') {
                writeSse({
                    id: 'chatcmpl-tool',
                    object: 'chat.completion.chunk',
                    created: 1700000000,
                    model: body.model ?? 'test-model',
                    choices: [
                        {
                            index: 0,
                            delta: {
                                role: 'assistant',
                                tool_calls: [
                                    {
                                        index: 0,
                                        id: step.callId,
                                        type: 'function',
                                        function: {
                                            name: step.name,
                                            arguments: JSON.stringify(step.arguments)
                                        }
                                    }
                                ]
                            },
                            finish_reason: null
                        }
                    ]
                })
                writeSse({
                    id: 'chatcmpl-tool',
                    object: 'chat.completion.chunk',
                    created: 1700000000,
                    model: body.model ?? 'test-model',
                    choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
                    usage: { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 }
                })
                res.write('data: [DONE]\n\n')
                res.end()
            }
        })
    })

    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const addr = server.address()
    if (!addr || typeof addr === 'string') {
        throw new Error('Failed to bind fake OpenAI server')
    }

    return {
        baseUrl: `http://127.0.0.1:${addr.port}/v1`,
        requests,
        titleRequests,
        close: () =>
            new Promise<void>((resolveClose) => {
                server.close(() => resolveClose())
            })
    }
}
