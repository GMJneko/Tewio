/**
 * Incremental WHATWG Server-Sent Events (SSE) frame parser.
 * Supports arbitrary chunk splits, CRLF/LF/CR endings, multi-line data fields,
 * and silently skips comment frames (e.g. `: keepalive`).
 */

export interface SseFrame {
  id: string | null
  event: string | null
  data: string
}

export class SseFrameParser {
  private buffer = ''
  private skipLF = false
  private eventId: string | null = null
  private eventName: string | null = null
  private dataLines: string[] = []

  public feed(chunk: string): SseFrame[] {
    if (!chunk) return []
    const frames: SseFrame[] = []
    // 图片的 Base64 可能横跨数百个分块。只扫描新块，避免反复扫描整行。
    let lineStart = this.skipLF && chunk.startsWith('\n') ? 1 : 0
    this.skipLF = chunk.endsWith('\r')
    for (let i = lineStart; i < chunk.length; i++) {
      if (chunk[i] !== '\r' && chunk[i] !== '\n') continue
      const emitted = this.processLine(this.buffer + chunk.slice(lineStart, i))
      this.buffer = ''
      if (emitted) frames.push(emitted)
      if (chunk[i] === '\r' && chunk[i + 1] === '\n') i++
      lineStart = i + 1
    }
    this.buffer += chunk.slice(lineStart)
    return frames
  }

  public flush(): SseFrame[] {
    this.skipLF = false
    const frames: SseFrame[] = []
    if (this.buffer.length > 0) {
      const trailing = this.buffer
      this.buffer = ''
      const emitted = this.processLine(trailing)
      if (emitted) frames.push(emitted)
    }
    const finalFrame = this.dispatchFrame()
    if (finalFrame) frames.push(finalFrame)
    return frames
  }

  private processLine(line: string): SseFrame | null {
    if (line === '') {
      return this.dispatchFrame()
    }
    if (line.startsWith(':')) {
      return null
    }
    const colonIdx = line.indexOf(':')
    let field: string
    let value: string
    if (colonIdx === -1) {
      field = line
      value = ''
    } else {
      field = line.slice(0, colonIdx)
      value = line.slice(colonIdx + 1)
      if (value.startsWith(' ')) {
        value = value.slice(1)
      }
    }

    if (field === 'id') {
      if (!value.includes('\0')) {
        this.eventId = value
      }
    } else if (field === 'event') {
      this.eventName = value
    } else if (field === 'data') {
      this.dataLines.push(value)
    }
    return null
  }

  private dispatchFrame(): SseFrame | null {
    if (this.dataLines.length === 0) {
      this.eventName = null
      return null
    }
    const frame: SseFrame = {
      id: this.eventId,
      event: this.eventName,
      data: this.dataLines.join('\n')
    }
    this.eventName = null
    this.dataLines = []
    return frame
  }
}
