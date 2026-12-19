import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Collapsible } from 'radix-ui'
import { ChevronRight, Copy, GitBranch, Loader2, MessagesSquare, Quote } from 'lucide-react'
import {
  formatDurationZh,
  createTimelineProjector,
  type ProjectedTurn,
  type ProjectedTurnItem
} from '@renderer/sdk/event-projection'
import { copyText } from '@renderer/ui/clipboard'
import { useSessionStore } from '@renderer/stores/session-store'
import { openSideChat } from '@renderer/stores/sidebar-store'
import { useChatStore } from './chat-store'
import { cn } from '@renderer/ui/cn'
import { InlineNotice } from '@renderer/ui/InlineNotice'
import { toast } from '@renderer/ui/toast'
import { MarkdownRenderer } from '@renderer/ui/markdown/MarkdownRenderer'
import { ScrollArea } from '@renderer/ui/ScrollArea'
import { ComposerCard } from './ComposerCard'
import { OutgoingPrompt, UserMessageBubble } from './UserMessageBubble'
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

function ReplyActionBar({
  content,
  question,
  messageId,
  visible
}: {
  content: string
  question?: string
  messageId?: string
  visible: boolean
}): React.JSX.Element {
  const side = useChatStore((s) => !!s.afterMessageId)
  const sourceId = useChatStore((s) =>
    s.activeSessionId && !s.submittingSessionIds[s.activeSessionId] ? s.activeSessionId : null
  )
  const action =
    'inline-flex size-7 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-40'
  function quoteReply(): void {
    const main = useSessionStore.getState()
    if (!main.activeSessionId) return
    const draft = main.drafts[main.activeSessionId]?.text
    const quote = content
      .split('\n')
      .map((line) => '> ' + line)
      .join('\n')
    main.setDraft({ text: [draft, quote].filter(Boolean).join('\n\n') + '\n\n' })
    const input = document.querySelector<HTMLTextAreaElement>(
      '[data-chat-view="main"] [data-chat-input]'
    )
    if (input) input.focus()
    else toast.success('已引用到主会话草稿')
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
        onClick={() => void copyText(content)}
        title="复制"
        aria-label="复制"
        className={action}
      >
        <Copy className="h-4 w-4" strokeWidth={1.85} />
      </button>
      {messageId &&
        (side ? (
          <button
            type="button"
            className={action}
            disabled={!visible}
            onClick={quoteReply}
            title="引用到主会话"
            aria-label="引用到主会话"
          >
            <Quote className="size-4" strokeWidth={1.85} />
          </button>
        ) : (
          <>
            <button
              type="button"
              disabled={!visible || !sourceId}
              onClick={() => {
                if (sourceId)
                  void useSessionStore
                    .getState()
                    .forkSession(sourceId, messageId)
                    .catch(toast.error)
              }}
              title="从这里创建分支"
              aria-label="从这里创建分支"
              className={action}
            >
              <GitBranch className="size-4" strokeWidth={1.85} />
            </button>
            <button
              type="button"
              className={action}
              disabled={!visible || !sourceId}
              onClick={() => openSideChat(messageId, question?.trim() || content)}
              title="在侧边提问"
              aria-label="在侧边提问"
            >
              <MessagesSquare className="size-4" strokeWidth={1.85} />
            </button>
          </>
        ))}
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
  const reply =
    textTail ?? (turn.replyMessageId && turn.items.findLast((item) => item.kind === 'text'))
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
        {reply && (
          <ReplyActionBar
            content={reply.text}
            question={turn.user?.text}
            messageId={turn.status === 'completed' ? turn.replyMessageId : undefined}
            visible={!isRunning}
          />
        )}

        <InlineNotice message={turn.error} />
      </div>
    </div>
  )
})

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

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const positionedSessionRef = useRef<string | null>(null)
  const [projectSessionToTimeline] = useState(createTimelineProjector)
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
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <ScrollArea
        ref={scrollContainerRef}
        className={cn(
          'flex-1 [scrollbar-gutter:stable_both-edges]',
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

        <div className="h-4" />
      </ScrollArea>

      <div className={cn('shrink-0 pb-4 pt-1', side ? 'px-3.5' : 'px-[30px]')}>
        <div className="mx-auto max-w-[760px]">
          <InteractionBanner
            key={activeSessionId ?? 'none'}
            pendingInteractions={timeline.pendingInteractions}
          >
            <ComposerCard
              isRunning={isRunning}
              placeholder={side && !isRunning ? '在 Side Chat 中提问' : undefined}
            />
          </InteractionBanner>
        </div>
      </div>
    </div>
  )
}
