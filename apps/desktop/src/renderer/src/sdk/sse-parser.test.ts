import { describe, expect, it } from 'vitest'
import { SseFrameParser, type SseFrame } from './sse-parser'

describe('SseFrameParser (failure-mode suite)', () => {
  it('parses frames split across arbitrary chunk and CRLF boundaries', () => {
    const parser = new SseFrameParser()
    const raw = 'id: 1\r\nevent: text.delta\r\ndata: {"seq":1,"text":"你好"}\r\n\r\n'
    const collected: SseFrame[] = []
    for (const ch of raw) {
      collected.push(...parser.feed(ch))
    }
    expect(collected).toEqual([
      {
        id: '1',
        event: 'text.delta',
        data: '{"seq":1,"text":"你好"}'
      }
    ])
  })

  it('keeps large image lines intact across chunks and split CRLF separators', () => {
    const parser = new SseFrameParser()
    const data = JSON.stringify({ images: [{ data: 'a'.repeat(1024 * 1024) }] })
    const body = `data: ${data}\r`
    const frames: SseFrame[] = []
    for (let i = 0; i < body.length; i += 4096) frames.push(...parser.feed(body.slice(i, i + 4096)))
    frames.push(...parser.feed('\n\r'), ...parser.feed('\ndata: end\r\r'), ...parser.flush())
    expect(frames.map((frame) => frame.data)).toEqual([data, 'end'])
  })

  it('ignores keepalive comments and empty frames', () => {
    const parser = new SseFrameParser()
    const frames = parser.feed(
      ': keepalive\n\n: another comment\n\nid: 2\nevent: workflow.started\ndata: {"ok":true}\n\n'
    )
    expect(frames).toHaveLength(1)
    expect(frames[0]).toEqual({
      id: '2',
      event: 'workflow.started',
      data: '{"ok":true}'
    })
  })

  it('concatenates multi-line data fields and flushes trailing frame at EOF', () => {
    const parser = new SseFrameParser()
    const f1 = parser.feed('id: 7\ndata: line1\ndata: line2\n\n')
    expect(f1).toEqual([{ id: '7', event: null, data: 'line1\nline2' }])

    const f2 = parser.feed('id: 8\nevent: workflow.completed\ndata: {"done":true}')
    expect(f2).toEqual([])
    expect(parser.flush()).toEqual([
      { id: '8', event: 'workflow.completed', data: '{"done":true}' }
    ])
  })
})
