import { useEffect, useLayoutEffect, useRef, useState } from 'react'

/** 每帧最少推进的字符数。 */
const MIN_CHARS_PER_FRAME = 2
/** 积压字符在约 N 帧内追平，避免显示越落越远。 */
const CATCH_UP_FRAMES = 12

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export interface StreamingText {
  /** 当前应显示的文本。 */
  visible: string
  /** 上一帧已显示的长度：此位置之后的字符是新增部分，用于淡入。 */
  stableLength: number
}

interface Progress {
  shown: number
  prev: number
}

/**
 * 把流式到达的 `text` 平滑推进为逐字显示。
 * `streaming=false` 或开启减少动效时直接返回全文。
 */
export function useStreamingText(text: string, streaming: boolean): StreamingText {
  const animate = streaming && !prefersReducedMotion()
  const [progress, setProgress] = useState<Progress>(() => {
    const start = animate ? 0 : text.length
    return { shown: start, prev: start }
  })
  const targetRef = useRef(text.length)

  useLayoutEffect(() => {
    targetRef.current = text.length
  }, [text.length])

  useEffect(() => {
    if (!animate) return
    let frame = 0
    const tick = (): void => {
      setProgress((cur) => {
        const target = targetRef.current
        if (cur.shown >= target) return cur
        const step = Math.max(MIN_CHARS_PER_FRAME, Math.ceil((target - cur.shown) / CATCH_UP_FRAMES))
        return { prev: cur.shown, shown: Math.min(target, cur.shown + step) }
      })
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [animate])

  if (!animate) return { visible: text, stableLength: text.length }
  const length = Math.min(progress.shown, text.length)
  return { visible: text.slice(0, length), stableLength: Math.min(progress.prev, length) }
}
