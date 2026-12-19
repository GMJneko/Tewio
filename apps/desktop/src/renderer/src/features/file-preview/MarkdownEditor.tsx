/** 渲染视图本身是编辑器。文件链接的装饰不写入 Markdown 文本。 */
import { useLayoutEffect, useMemo, useRef } from 'react'
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import {
  Bold,
  Italic,
  Heading1,
  Heading2,
  List,
  ListOrdered,
  ListChecks,
  Quote,
  Code,
  SquareCode,
  Table,
  Strikethrough
} from 'lucide-react'
import { candidates, parseReference } from '@renderer/ui/markdown/file-references'
import { openTab } from '@renderer/stores/sidebar-store'
import { cn } from '@renderer/ui/cn'
import type { EditorProps, FileTab } from './editor-types'
import { markdownExtensions, markdownParts } from './markdown-extensions'

const tools = [
  [
    '一级标题',
    Heading1,
    'heading',
    (e: Editor) => e.chain().focus().toggleHeading({ level: 1 }).run()
  ],
  [
    '二级标题',
    Heading2,
    'heading',
    (e: Editor) => e.chain().focus().toggleHeading({ level: 2 }).run()
  ],
  ['加粗', Bold, 'bold', (e: Editor) => e.chain().focus().toggleBold().run()],
  ['斜体', Italic, 'italic', (e: Editor) => e.chain().focus().toggleItalic().run()],
  ['删除线', Strikethrough, 'strike', (e: Editor) => e.chain().focus().toggleStrike().run()],
  ['行内代码', Code, 'code', (e: Editor) => e.chain().focus().toggleCode().run()],
  ['无序列表', List, 'bulletList', (e: Editor) => e.chain().focus().toggleBulletList().run()],
  [
    '有序列表',
    ListOrdered,
    'orderedList',
    (e: Editor) => e.chain().focus().toggleOrderedList().run()
  ],
  ['任务列表', ListChecks, 'taskList', (e: Editor) => e.chain().focus().toggleTaskList().run()],
  ['引用', Quote, 'blockquote', (e: Editor) => e.chain().focus().toggleBlockquote().run()],
  ['代码块', SquareCode, 'codeBlock', (e: Editor) => e.chain().focus().toggleCodeBlock().run()],
  [
    '插入表格',
    Table,
    'table',
    (e: Editor) => e.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()
  ]
] as const
function FormatBar({ editor }: { editor: Editor }): React.JSX.Element {
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      tools.map(([, , mark], i) =>
        mark === 'heading' ? e.isActive(mark, { level: i + 1 }) : e.isActive(mark)
      )
  })
  return (
    <div
      role="toolbar"
      aria-label="Markdown 格式"
      className="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-hairline px-2 py-1"
    >
      {tools.map(([name, Icon, , apply], i) => (
        <button
          type="button"
          key={name}
          title={name}
          aria-pressed={active[i]}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => apply(editor)}
          className={cn(
            'inline-flex size-7 items-center justify-center rounded-chip text-fg-secondary hover:bg-hover hover:text-fg',
            active[i] && 'bg-active text-fg',
            (i === 2 || i === 6 || i === 9) && 'ml-1.5'
          )}
        >
          <Icon className="size-4" strokeWidth={1.8} />
        </button>
      ))}
    </div>
  )
}

const positions = new WeakMap<FileTab, { top: number; from: number; to: number }>()
export function MarkdownEditor({
  tab,
  text,
  editable,
  onChange,
  formatting
}: EditorProps & { formatting: boolean }): React.JSX.Element {
  const extensions = useMemo(() => markdownExtensions(), [])
  const container = useRef<HTMLDivElement>(null)
  const initial = useMemo(() => markdownParts(text), [text])
  const parts = useRef(initial)
  const lastText = useRef(text)
  const editor = useEditor(
    {
      extensions,
      content: initial.body,
      contentType: 'markdown',
      editable,
      immediatelyRender: false,
      editorProps: {
        attributes: {
          class: 'tewio-prose tewio-md-editor min-h-full px-5 pt-4 pb-20 outline-none',
          'aria-label': 'Markdown 编辑器',
          role: 'textbox',
          'aria-multiline': 'true'
        },
        decorations(state) {
          const marks: Decoration[] = []
          state.doc.descendants((node, pos) => {
            if (node.type.name === 'codeBlock') return false
            if (!node.isText || !node.text) return
            const href = node.marks.find((m) => m.type.name === 'link')?.attrs.href
            if (typeof href === 'string') {
              marks.push(Decoration.inline(pos, pos + node.nodeSize, { title: href }))
              return
            }
            for (const { raw, index } of candidates(node.text)) {
              marks.push(
                Decoration.inline(pos + index, pos + index + raw.length, {
                  class: 'tewio-md-ref',
                  'data-path': raw,
                  title: raw
                })
              )
            }
            return
          })
          return DecorationSet.create(state.doc, marks)
        },
        handleDOMEvents: {
          click(view, event) {
            if (!(event.target instanceof Element)) return false
            const link = event.target.closest('a,[data-path]')
            const href = link?.getAttribute('href') ?? link?.getAttribute('data-path')
            if (!href) return false
            event.preventDefault()
            if (view.editable && !event.metaKey && !event.ctrlKey) return false
            const ref = parseReference(href)
            if (ref) {
              const key = tab.fileKey
              openTab({
                kind: 'file',
                ...ref,
                baseDir: key.slice(0, Math.max(key.lastIndexOf('/'), key.lastIndexOf('\\')) + 1)
              })
            } else if (/^https?:\/\//i.test(href))
              window.open(href, '_blank', 'noopener,noreferrer')
            return true
          }
        }
      },
      onUpdate({ editor: instance, transaction }) {
        if (!editable || !transaction.docChanged) return
        const { prefix, suffix } = parts.current
        const content = prefix + instance.getMarkdown() + suffix
        lastText.current = content
        onChange(content)
      }
    },
    [tab]
  )
  useLayoutEffect(() => {
    if (!editor) return
    if (editor.isEditable !== editable) editor.setEditable(editable, false)
    editor.view.dom.setAttribute('aria-readonly', String(!editable))
    if (text === lastText.current) return
    lastText.current = text
    parts.current = initial
    editor
      .chain()
      .setMeta('addToHistory', false)
      .setContent(parts.current.body, { contentType: 'markdown', emitUpdate: false })
      .run()
  }, [editor, editable, text, initial])
  useLayoutEffect(() => {
    const view = container.current
    if (!view || !editor) return
    const old = positions.get(tab)
    if (old) {
      editor.commands.setTextSelection(old)
      view.scrollTop = old.top
    }
    return () => {
      const { from, to } = editor.state.selection
      positions.set(tab, { from, to, top: view.scrollTop })
    }
  }, [tab, editor])
  return (
    <>
      {editor && editable && formatting && <FormatBar editor={editor} />}
      <div className="min-h-0 flex-1 overflow-y-auto bg-canvas select-text" ref={container}>
        <EditorContent editor={editor} className="h-full" />
      </div>
    </>
  )
}
