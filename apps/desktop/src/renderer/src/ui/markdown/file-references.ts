/** Markdown 引用只负责识别路径，文件是否存在、在哪里打开由调用方决定。 */
import { createContext, type ComponentType, type ReactNode } from 'react'
import type { Element, ElementContent, Root } from 'hast'

export interface ReferenceProps {
  raw: string
  children?: ReactNode
}
export const FileReferenceContext = createContext<ComponentType<ReferenceProps> | null>(null)

export function parseReference(raw: string): { path: string; line?: number } | null {
  const value = raw.trim()
  if (!value || value.startsWith('#') || value.startsWith('//') || value.includes('\n')) return null
  const match = /(?:#L(\d+)(?:-L?\d+)?|:(\d+)(?::\d+)?)$/i.exec(value)
  let path = value.slice(0, match?.index).replace(/#.*/, '')
  if (/^file:\/\//i.test(path)) {
    if (!/^file:\/\/(?:localhost)?\//i.test(path)) return null
    path = path.replace(/^file:\/\/(?:localhost)?/i, '').replace(/^\/([a-z]:\/)/i, '$1')
  } else if (/^[a-z][a-z\d+.-]*:/i.test(path) && !/^[a-z]:[/\\]/i.test(path)) return null
  if (!path || /[/\\]$/.test(path)) return null
  try {
    path = decodeURIComponent(path)
  } catch {
    return null
  }
  const line = Number(match?.[1] ?? match?.[2])
  return { path, ...(Number.isSafeInteger(line) && line > 0 ? { line } : {}) }
}

// 先按边界取完整 token，避免从 URL、邮箱和长标识符中截出部分路径。
const token =
  /(?:https?:\/\/|file:\/\/|[a-z]:[/\\]|~[/\\]|\.{1,2}[/\\]|\/)?[\p{L}\p{N}_.@-]+(?:[/\\][\p{L}\p{N}_.@-]+)*(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)?/giu
export function candidates(text: string): { raw: string; index: number }[] {
  const found: { raw: string; index: number }[] = []
  for (const match of text.matchAll(token)) {
    const raw = match[0].replace(/\.+$/, '')
    if (
      !raw ||
      raw.includes('@') ||
      /^https?:/i.test(raw) ||
      !/[.][a-z\d_-]{1,16}(?:[:#].*)?$/i.test(raw)
    )
      continue
    if (match.index && /[:/@\\]/.test(text.charAt(match.index - 1))) continue
    found.push({ raw, index: match.index })
  }
  return found
}
function reference(raw: string, children: ElementContent[]): Element {
  return { type: 'element', tagName: 'span', properties: { 'data-local-ref': raw }, children }
}

export function rehypeFileReferences() {
  return (root: Root): void => {
    function walk(parent: Root | Element): void {
      const nodes: ElementContent[] = []
      for (const child of parent.children as ElementContent[]) {
        if (child.type === 'text') {
          let cursor = 0
          for (const { raw, index } of candidates(child.value)) {
            if (index > cursor)
              nodes.push({ type: 'text', value: child.value.slice(cursor, index) })
            nodes.push(reference(raw, [{ type: 'text', value: raw }]))
            cursor = index + raw.length
          }
          if (cursor < child.value.length)
            nodes.push({ type: 'text', value: child.value.slice(cursor) })
          continue
        }
        if (child.type === 'element') {
          const tag = child.tagName
          const href = child.properties.href
          if (tag === 'a' && typeof href === 'string' && parseReference(href)) {
            nodes.push(reference(href, child.children))
            continue
          }
          if (tag === 'code' && child.children.length === 1 && child.children[0]?.type === 'text') {
            const raw = child.children[0].value
            if (/[./\\]/.test(raw) && raw.length < 1024 && parseReference(raw)) {
              nodes.push(reference(raw, [child]))
              continue
            }
          }
          if (
            !['pre', 'code', 'a', 'math', 'svg', 'button'].includes(tag) &&
            !String(child.properties.className).includes('katex')
          )
            walk(child)
        }
        nodes.push(child)
      }
      parent.children = nodes
    }
    walk(root)
  }
}
