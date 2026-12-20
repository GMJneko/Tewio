import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { Loader2, MessagesSquare } from 'lucide-react'
import { createTimelineProjector } from '@renderer/sdk/event-projection'
import { useChatStore } from './chat-store'
import { cn } from '@renderer/ui/cn'
import { InlineNotice } from '@renderer/ui/InlineNotice'
import { ScrollArea } from '@renderer/ui/ScrollArea'
import { ComposerCard } from './ComposerCard'
import { OutgoingPrompt } from './UserMessageBubble'
import { InteractionBanner } from './InteractionBanner'
import { TurnItem, TurnItemList } from './TurnItem'

export function ConversationView({ header }: { header?: ReactNode }): React.JSX.Element {
  const activeSessionId = useChatStore((s) => s.activeSessionId)
  const side = useChatStore((s) => !!s.afterMessageId)
  const messages = useChatStore((s) => s.messages)
  const pendingInteractions = useChatStore((state) => state.pendingInteractions)
  const notice = useChatStore((state) => state.notice)
  const isStreaming = useChatStore((s) => s.isStreaming)
  const outgoing = useChatStore((s) => s.outgoingPrompt)
  const awaitingTurn = outgoing?.failure === null
  const loadingSession = useChatStore((s) => s.loadingSession)
  const error = useChatStore((s) => s.error)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const dockRef = useRef<HTMLDivElement | null>(null)
  const dockHeightRef = useRef(0)
  const positionedSessionRef = useRef<string | null>(null)
  const inheritedUsage = useChatStore((s) => s.inheritedUsage)
  const projectSessionToTimeline = useMemo(
    () => createTimelineProjector(inheritedUsage),
    [inheritedUsage]
  )
  const timeline = useMemo(
    () =>
      projectSessionToTimeline(messages, isStreaming && !awaitingTurn, pendingInteractions, notice),
    [projectSessionToTimeline, messages, isStreaming, awaitingTurn, pendingInteractions, notice]
  )

  const isRunning = isStreaming || timeline.isRunning
  const showStartup =
    !loadingSession &&
    !pendingInteractions.length &&
    (awaitingTurn || (isStreaming && !timeline.turns.length && !error))

  const lastUserTurnId = useMemo(() => {
    for (let i = timeline.turns.length - 1; i >= 0; i--) {
      const turn = timeline.turns[i]
      if (turn?.user) return turn.id
    }
    return null
  }, [timeline.turns])

  // 输入区浮于消息流底部上方，动态同步底部占位高度并在贴底增高时保持最新消息可见。
  useLayoutEffect(() => {
    const container = containerRef.current
    const dock = dockRef.current
    if (!container || !dock) return

    const syncDockHeight = (): void => {
      const next = Math.ceil(dock.getBoundingClientRect().height)
      const prev = dockHeightRef.current
      if (next === prev) return
      const scroller = scrollContainerRef.current
      const nearBottom =
        prev > 0 && scroller
          ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 24
          : false
      dockHeightRef.current = next
      container.style.setProperty('--composer-dock-height', `${next}px`)
      if (scroller && nearBottom && next > prev) {
        scroller.scrollTop = scroller.scrollHeight
      }
    }

    syncDockHeight()
    const observer = new ResizeObserver(syncDockHeight)
    observer.observe(dock)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return
    if (loadingSession) {
      positionedSessionRef.current = null
      return
    }
    if (positionedSessionRef.current !== activeSessionId || outgoing) {
      el.scrollTop = el.scrollHeight
      positionedSessionRef.current = activeSessionId
      return
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    // ScrollArea 内层为启用弹性滚动带有 1px 最小溢出，已在底部附近时不触发多余平滑滚动。
    if (distanceFromBottom > 2 && distanceFromBottom < 180) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }
  }, [
    activeSessionId,
    loadingSession,
    messages,
    outgoing,
    showStartup,
    timeline.pendingInteractions.length
  ])

  return (
    <div ref={containerRef} className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <ScrollArea
        ref={scrollContainerRef}
        className={cn(
          'flex-1 scroll-pb-(--composer-dock-height) [scrollbar-gutter:stable_both-edges]',
          side ? 'scroll-pt-16 px-3' : 'px-6'
        )}
        contentClassName={cn('mx-auto max-w-[760px]', side ? 'space-y-5 py-4' : 'space-y-8 py-6')}
      >
        {header}
        {side && !loadingSession && !timeline.turns.length && !isRunning && !outgoing && !error && (
          <div className="flex flex-col items-center gap-2 px-3 py-12 text-center">
            <MessagesSquare className="mb-1 size-6 text-fg-muted" strokeWidth={1.5} />
            <p className="text-body font-medium text-fg">围绕这条回复提问</p>
            <p className="text-ui text-fg-muted">侧聊内容不会写入主会话。关闭标签后丢弃。</p>
          </div>
        )}
        {loadingSession ? (
          <div className="flex items-center justify-center gap-2 py-16 text-ui text-fg-muted">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>正在加载历史会话...</span>
          </div>
        ) : (
          timeline.turns.map((turn) => (
            <TurnItem
              key={turn.id}
              turn={turn}
              canEditUserMessage={turn.id === lastUserTurnId && !isRunning && !awaitingTurn}
            />
          ))
        )}

        {(outgoing || showStartup) && (
          <div className="space-y-2">
            <OutgoingPrompt />
            {showStartup && <TurnItemList items={notice ? [notice] : []} streaming />}
          </div>
        )}

        {/* 同一次失败可能同时来自最后一条回复和会话终态，只补充回复中未显示的错误。 */}
        {error !== timeline.turns.at(-1)?.error && <InlineNotice message={error} />}

        <div aria-hidden style={{ height: 'calc(var(--composer-dock-height, 0px) + 16px)' }} />
      </ScrollArea>

      <div
        ref={dockRef}
        className={cn(
          'pointer-events-none absolute inset-x-0 bottom-0 z-20',
          side ? 'px-3' : 'px-6'
        )}
      >
        {/* 仅遮住输入框下半部与底部留白，避免文字从底角漏出，同时让顶部圆角自然遮挡正文。 */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-2 bottom-0 h-16 bg-linear-to-t from-canvas from-70% to-transparent"
        />
        <div className="pointer-events-auto relative mx-auto max-w-[760px] pb-4">
          <InteractionBanner
            key={activeSessionId ?? 'none'}
            pendingInteractions={timeline.pendingInteractions}
          >
            <ComposerCard
              isRunning={isRunning}
              usage={timeline.latestUsage}
              placeholder={side && !isRunning ? '在 Side Chat 中提问' : undefined}
            />
          </InteractionBanner>
        </div>
      </div>
    </div>
  )
}
