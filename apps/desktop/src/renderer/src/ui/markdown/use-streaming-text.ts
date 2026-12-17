import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/** 每帧最少推进的字符数。 */
const MIN_CHARS_PER_FRAME = 2
/** 积压字符在约 N 帧内追平，避免显示越落越远。 */
const CATCH_UP_FRAMES = 12

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * 把流式到达的 `text` 平滑推进为逐字显示。
 * 历史消息（挂载时 `streaming=false`）或开启减少动效时直接返回全文；
 * 流式结束时继续把剩余缓冲字符平稳吐完，避免在结束帧硬切。
 */
export function useStreamingText(text: string, streaming: boolean): string {
  const reduced = prefersReducedMotion()
  const [wasStreaming, setWasStreaming] = useState(streaming)
  if (streaming && !wasStreaming) setWasStreaming(true)

  const [shown, setShown] = useState(() => (streaming && !reduced ? 0 : text.length))
  const targetRef = useRef(text.length)

  useLayoutEffect(() => {
    targetRef.current = text.length
  }, [text.length])

  const draining = !reduced && (streaming || (wasStreaming && shown < text.length))

  useEffect(() => {
    if (!draining) return
    let frame = 0
    const tick = (): void => {
      setShown((cur) => {
        const target = targetRef.current
        if (cur >= target) return cur === target ? cur : target
        const step = Math.max(MIN_CHARS_PER_FRAME, Math.ceil((target - cur) / CATCH_UP_FRAMES))
        return Math.min(target, cur + step)
      })
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [draining])

  if (reduced || !wasStreaming) return text
  const length = Math.min(shown, text.length)
  return length === text.length ? text : text.slice(0, length)
}
