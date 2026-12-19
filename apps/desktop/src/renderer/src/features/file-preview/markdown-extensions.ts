/** Markdown 读写使用同一组语法规则。额外保留文档头部元数据和末尾换行。 */
import { StarterKit } from '@tiptap/starter-kit'
import { Image } from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'
import type { Extensions } from '@tiptap/react'

export function markdownExtensions(): Extensions {
  return [
    StarterKit.configure({
      link: { openOnClick: false, autolink: false },
      underline: false,
      trailingNode: false
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false } }),
    Image.configure({ inline: true, allowBase64: true }),
    Markdown.configure({ markedOptions: { gfm: true } })
  ]
}

export function markdownParts(source: string): { prefix: string; body: string; suffix: string } {
  const prefix = source.match(/^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n+|$)/)?.[0] ?? ''
  const rest = source.slice(prefix.length)
  const suffix = rest.match(/\n+$/)?.[0] ?? ''
  return { prefix, body: rest.slice(0, rest.length - suffix.length), suffix }
}
