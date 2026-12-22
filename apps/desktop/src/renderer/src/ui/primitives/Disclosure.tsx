import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Collapsible } from 'radix-ui'

interface DisclosureProps {
  open: boolean
  children: ReactNode
  keepMounted?: boolean
}

/** 共享可中断的展开和收起过渡。关闭时立即禁止交互，过渡结束后再卸载内容。 */
export function Disclosure({
  open,
  children,
  keepMounted = false
}: DisclosureProps): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const visible = open || keepMounted
  const [present, setPresent] = useState(visible)
  if (visible && !present) setPresent(true)

  useEffect(() => {
    if (visible || !present) return

    // 只等待本层的高度过渡。减少动态效果时没有过渡，快速重新展开时取消卸载。
    let cancelled = false
    const transitions = ref.current!.getAnimations()
    void Promise.allSettled(transitions.map((transition) => transition.finished)).then(() => {
      if (!cancelled) setPresent(false)
    })
    return () => {
      cancelled = true
    }
  }, [visible, present])

  return (
    <div
      ref={ref}
      className="tewio-collapsible"
      data-state={open ? 'open' : 'closed'}
      inert={!open}
      aria-hidden={!open}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="tewio-collapsible-inner">{present && children}</div>
      </div>
    </div>
  )
}

/** 由 Disclosure 控制卸载时机，保留 Radix 对触发按钮与内容的关联。 */
export function CollapsibleContent({
  open,
  children
}: Pick<DisclosureProps, 'open' | 'children'>): React.JSX.Element {
  return (
    <Disclosure open={open}>
      <Collapsible.Content forceMount>{children}</Collapsible.Content>
    </Disclosure>
  )
}
