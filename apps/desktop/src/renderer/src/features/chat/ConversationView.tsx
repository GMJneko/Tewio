import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Collapsible } from 'radix-ui'
import {
  AlertCircle,
  Check,
  ChevronRight,
  Copy,
  Loader2,
  MoreHorizontal,
  Pencil
} from 'lucide-react'
import {
  formatDurationZh,
  projectSessionToTimeline,
  type ProjectedTurn,
  type ProjectedTurnItem
} from '@renderer/sdk/event-projection'
import { useSessionStore } from '@renderer/stores/session-store'
import { cn } from '@renderer/ui/cn'
import { MessageText } from './MessageText'
import { MarkdownRenderer } from '@renderer/ui/markdown/MarkdownRenderer'
import { ScrollArea } from '@renderer/ui/ScrollArea'
import { ComposerCard } from './ComposerCard'
import { ImagePreview } from './ImagePreview'
import { InteractionBanner } from './InteractionBanner'
import { ActivityCluster, type ActivityStep } from './ToolGroupSummary'

type GroupedRenderBlock =
  | { id: string; kind: 'activity'; steps: ActivityStep[] }
  | Extract<ProjectedTurnItem, { kind: 'text' | 'notice' }>

/**
 * Merge consecutive silent thinking + tool_group steps into a single collapsible ActivityCluster,
 * while preserving exact chronological interleaving around visible narration texts and notices.
 */
function groupConsecutiveActivity(
  items: ProjectedTurnItem[],
  streaming: boolean
): GroupedRenderBlock[] {
  const blocks: GroupedRenderBlock[] = []
  for (const item of items) {
    if (item.kind === 'thinking' || item.kind === 'tool_group') {
      const last = blocks[blocks.length - 1]
      if (last && last.kind === 'activity') {
        last.steps.push(item)
      } else {
        // 启动提示与首个思考或工具共用组件，保留文字和箭头的过渡状态。
        const id = blocks.length === 0 ? 'cluster:first' : `cluster:${item.id}`
        blocks.push({ id, kind: 'activity', steps: [item] })
      }
    } else {
      blocks.push(item)
    }
  }
  if (!blocks.length && streaming) {
    blocks.push({ id: 'cluster:first', kind: 'activity', steps: [] })
  }
  return blocks
}

function TurnItemList({
  items,
  streaming = false
}: {
  items: ProjectedTurnItem[]
  /** 本轮仍在运行：最后一个正文块逐字动画。 */
  streaming?: boolean
}): React.JSX.Element {
  const blocks = useMemo(() => groupConsecutiveActivity(items, streaming), [items, streaming])

  return (
    <div className="space-y-3">
      {blocks.map((block, idx) => {
        switch (block.kind) {
          case 'activity':
            return (
              <ActivityCluster
                key={block.id}
                steps={block.steps}
                active={streaming && idx === blocks.length - 1}
              />
            )
          case 'text':
            return (
              <MarkdownRenderer
                key={block.id}
                content={block.text}
                streaming={streaming && idx === blocks.length - 1}
              />
            )
          case 'notice':
            return (
              <div key={block.id} className="flex flex-wrap gap-1.5">
                <span className="rounded-full bg-subtle px-2.5 py-0.5 text-caption text-fg-muted">
                  {block.text}
                </span>
              </div>
            )
        }
      })}
    </div>
  )
}

function formatMessageTime(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  const d = new Date(ms)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

const UserMessageBubble = memo(function UserMessageBubble({
  user: { text, images },
  startedAt,
  canEdit
}: {
  user: NonNullable<ProjectedTurn['user']>
  startedAt: string
  canEdit: boolean
}): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)
  const timeLabel = useMemo(() => formatMessageTime(startedAt), [startedAt])

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const handleCopy = (): void => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        setCopied(false)
        timerRef.current = null
      }, 1600)
    })
  }

  return (
    <div className="flex justify-end">
      <div className="group/user flex max-w-[78%] flex-col items-end">
        {images?.length ? (
          <div className="flex flex-wrap justify-end gap-2 pb-1">
            {images.map((image, index) => (
              <ImagePreview
                key={index}
                image={image}
                index={index}
                className="max-h-48 max-w-full rounded-panel bg-subtle object-contain ring-1 ring-hairline"
              />
            ))}
          </div>
        ) : null}
        {text && (
          <div className="break-words rounded-dialog bg-bubble px-4 py-2.5 text-body text-black [-webkit-font-smoothing:auto] whitespace-pre-wrap select-text">
            <MessageText text={text} />
          </div>
        )}
        <div
          className={cn(
            'flex items-center gap-0.5 pt-1 pr-0.5 text-caption text-fg-secondary transition-opacity duration-150',
            copied
              ? 'opacity-100'
              : 'opacity-0 group-hover/user:opacity-100 focus-within:opacity-100'
          )}
        >
          {timeLabel && <span className="mr-1.5 tabular-nums select-none">{timeLabel}</span>}
          {text && (
            <button
              type="button"
              onClick={handleCopy}
              title={copied ? '已复制' : '复制'}
              aria-label={copied ? '已复制' : '复制'}
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
            >
              {copied ? (
                <Check className="h-4 w-4 text-fg" strokeWidth={1.85} />
              ) : (
                <Copy className="h-4 w-4" strokeWidth={1.85} />
              )}
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              title="编辑消息"
              aria-label="编辑消息"
              className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
            >
              <Pencil className="h-4 w-4" strokeWidth={1.85} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
})

function ReplyActionBar({
  content,
  visible
}: {
  content: string
  visible: boolean
}): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const handleCopy = (): void => {
    void navigator.clipboard.writeText(content).then(() => {
      setCopied(true)
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => {
        setCopied(false)
        timerRef.current = null
      }, 1600)
    })
  }

  return (
    <div
      aria-hidden={!visible}
      className={cn(
        '-ml-1.5 flex items-center gap-1 pt-0.5 transition-opacity duration-150',
        visible ? 'opacity-100' : 'pointer-events-none opacity-0'
      )}
    >
      <button
        type="button"
        tabIndex={visible ? 0 : -1}
        disabled={!visible}
        onClick={handleCopy}
        title={copied ? '已复制' : '复制'}
        aria-label={copied ? '已复制' : '复制'}
        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
      >
        {copied ? (
          <Check className="h-4 w-4 text-fg" strokeWidth={1.85} />
        ) : (
          <Copy className="h-4 w-4" strokeWidth={1.85} />
        )}
      </button>
      <button
        type="button"
        tabIndex={visible ? 0 : -1}
        disabled={!visible}
        title="更多操作"
        aria-label="更多操作"
        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
      >
        <MoreHorizontal className="h-4 w-4" strokeWidth={1.85} />
      </button>
    </div>
  )
}

const TurnItem = memo(function TurnItem({
  turn,
  canEditUserMessage
}: {
  turn: ProjectedTurn
  canEditUserMessage: boolean
}): React.JSX.Element {
  const isRunning = turn.status === 'running'
  // 运行中默认展开挂载，结束时切为 false 触发 Radix Collapsible 平滑收起；历史轮次初始即折叠。
  const [processOpen, setProcessOpen] = useState(isRunning)
  const [wasRunning, setWasRunning] = useState(isRunning)
  const [expandedAfterFinish, setExpandedAfterFinish] = useState(false)
  if (isRunning && !wasRunning) {
    setWasRunning(true)
    setProcessOpen(true)
    setExpandedAfterFinish(false)
  } else if (!isRunning && wasRunning) {
    setWasRunning(false)
    setProcessOpen(false)
  }

  const lastItem = turn.items[turn.items.length - 1]
  const textTail = lastItem?.kind === 'text' ? lastItem : null
  const finalItem = !isRunning ? textTail : null
  const processItems = textTail ? turn.items.slice(0, -1) : turn.items
  const showProcess = processItems.length > 0 || (isRunning && !turn.error && !textTail)
  const canCollapse = Boolean(finalItem && processItems.length > 0)

  const durationText = formatDurationZh(turn.durationMs)
  const collapsedLabel = durationText ? `用时 ${durationText}` : '执行过程'

  return (
    <div className="space-y-2">
      {turn.user && (
        <UserMessageBubble
          user={turn.user}
          startedAt={turn.startedAt}
          canEdit={canEditUserMessage}
        />
      )}

      <div className="space-y-3">
        {showProcess && (
          <Collapsible.Root
            open={canCollapse ? processOpen : true}
            onOpenChange={(next) => {
              setProcessOpen(next)
              if (canCollapse && next) setExpandedAfterFinish(true)
            }}
            className={cn(
              'border-b transition-colors duration-300',
              canCollapse ? 'border-hairline' : 'border-transparent'
            )}
          >
            <div
              aria-hidden={!canCollapse}
              className={cn(
                'tewio-process-trigger grid',
                canCollapse
                  ? 'grid-rows-[1fr] opacity-100'
                  : 'pointer-events-none grid-rows-[0fr] opacity-0'
              )}
            >
              <div className="overflow-hidden">
                <div className="pb-3">
                  <Collapsible.Trigger
                    tabIndex={canCollapse ? 0 : -1}
                    disabled={!canCollapse}
                    className="inline-flex items-center gap-1 rounded-control py-0.5 text-body text-fg-muted transition-colors hover:text-fg-secondary"
                  >
                    <span>{collapsedLabel}</span>
                    <ChevronRight
                      className={cn('tewio-chevron h-4 w-4', processOpen && 'rotate-90')}
                    />
                  </Collapsible.Trigger>
                </div>
              </div>
            </div>
            <Collapsible.Content className="tewio-collapsible">
              <div className={cn(expandedAfterFinish && 'pb-3')}>
                <TurnItemList items={processItems} streaming={isRunning && !textTail} />
              </div>
            </Collapsible.Content>
          </Collapsible.Root>
        )}

        {textTail && <TurnItemList items={[textTail]} streaming={isRunning} />}
        {textTail && <ReplyActionBar content={textTail.text} visible={!isRunning} />}

        {turn.error && (
          <div className="flex items-start gap-2 rounded-panel border border-danger-border bg-danger-subtle px-3.5 py-2.5 text-ui text-danger select-text">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>{turn.error}</div>
          </div>
        )}
      </div>
    </div>
  )
})

export function ConversationView(): React.JSX.Element {
  const activeSessionId = useSessionStore((s) => s.activeSessionId)
  const messages = useSessionStore((s) => s.messages)
  const pendingInteractions = useSessionStore((state) => state.pendingInteractions)
  const notice = useSessionStore((state) => state.notice)
  const isStreaming = useSessionStore((s) => s.isStreaming)
  const awaitingTurn = useSessionStore((s) => s.awaitingTurn)
  const loadingSession = useSessionStore((s) => s.loadingSession)
  const error = useSessionStore((s) => s.error)

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const positionedSessionRef = useRef<string | null>(null)
  const timeline = useMemo(
    () =>
      projectSessionToTimeline(messages, isStreaming && !awaitingTurn, pendingInteractions, notice),
    [messages, isStreaming, awaitingTurn, pendingInteractions, notice]
  )

  const isRunning = isStreaming || timeline.isRunning
  const showStartup =
    !loadingSession &&
    !pendingInteractions.length &&
    (awaitingTurn || (isStreaming && !timeline.turns.length && !error))

  const lastUserTurnId = useMemo(() => {
    for (let i = timeline.turns.length - 1; i >= 0; i--) {
      if (timeline.turns[i].user) return timeline.turns[i].id
    }
    return null
  }, [timeline.turns])

  useLayoutEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return
    if (loadingSession) {
      positionedSessionRef.current = null
      return
    }
    if (positionedSessionRef.current !== activeSessionId) {
      el.scrollTop = el.scrollHeight
      positionedSessionRef.current = activeSessionId
      return
    }
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    // ScrollArea 内层为启用弹性滚动带有 1px 最小溢出，已在底部附近时不触发多余平滑滚动。
    if (distanceFromBottom > 2 && distanceFromBottom < 180) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }
  }, [activeSessionId, loadingSession, messages, showStartup, timeline.pendingInteractions.length])

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <ScrollArea
        ref={scrollContainerRef}
        className="flex-1 px-6 [scrollbar-gutter:stable_both-edges]"
        contentClassName="mx-auto max-w-[760px] space-y-8 py-6"
      >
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

        {showStartup && <TurnItemList items={notice ? [notice] : []} streaming />}

        {error && (
          <div className="rounded-panel border border-danger-border bg-danger-subtle px-3.5 py-2.5 text-ui text-danger select-text">
            {error}
          </div>
        )}

        <div className="h-4" />
      </ScrollArea>

      <div className="shrink-0 px-[30px] pb-4 pt-1">
        <div className="mx-auto max-w-[760px]">
          <InteractionBanner
            key={activeSessionId ?? 'none'}
            pendingInteractions={timeline.pendingInteractions}
          >
            <ComposerCard isRunning={isRunning} />
          </InteractionBanner>
        </div>
      </div>
    </div>
  )
}
