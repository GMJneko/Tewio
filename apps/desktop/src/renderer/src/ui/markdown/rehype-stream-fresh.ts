import type { Element, ElementContent, Root, Text } from 'hast'

/** 插件与组件之间共享的游标：freshFrom 之前的渲染文本视为已显示。 */
export interface StreamCursor {
  freshFrom: number
  /** 本次渲染后的文本总长度（插件写入）。 */
  renderedLength: number
}

const SKIP_TAGS = new Set(['pre', 'code', 'math', 'svg'])

function isSkipped(el: Element): boolean {
  if (SKIP_TAGS.has(el.tagName)) return true
  const cls = el.properties?.className
  return Array.isArray(cls) && cls.some((c) => String(c).startsWith('katex'))
}

function textLength(node: ElementContent): number {
  if (node.type === 'text') return node.value.length
  if (node.type === 'element') return node.children.reduce((n, c) => n + textLength(c), 0)
  return 0
}

/**
 * 把渲染文本中 `cursor.freshFrom` 之后的部分包进 `.tewio-stream-fresh`，实现新增字符淡入。
 * 已显示部分不包裹，因而不会重复播放动画。
 */
export function rehypeStreamFresh(cursor: StreamCursor) {
  return (tree: Root): void => {
    // 上一次渲染的长度即本次的“已显示”边界。
    cursor.freshFrom = cursor.renderedLength
    let offset = 0
    const walk = (parent: Root | Element): void => {
      const next: Array<ElementContent> = []
      for (const child of parent.children as ElementContent[]) {
        if (child.type === 'element') {
          if (isSkipped(child)) offset += textLength(child)
          else walk(child)
          next.push(child)
        } else if (child.type === 'text') {
          const start = offset
          offset += child.value.length
          const cut = cursor.freshFrom - start
          if (cut >= child.value.length) {
            next.push(child)
          } else {
            const at = Math.max(0, cut)
            if (at > 0) next.push({ type: 'text', value: child.value.slice(0, at) } satisfies Text)
            next.push({
              type: 'element',
              tagName: 'span',
              properties: { className: ['tewio-stream-fresh'] },
              children: [{ type: 'text', value: child.value.slice(at) }]
            })
          }
        } else {
          next.push(child)
        }
      }
      ;(parent as Element).children = next
    }
    walk(tree)
    cursor.renderedLength = offset
  }
}
