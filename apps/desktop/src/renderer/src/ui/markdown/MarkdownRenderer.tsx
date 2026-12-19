import { FileReferenceContext, rehypeFileReferences } from './file-references'
import { useContext, isValidElement, memo, useMemo, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import type { PluggableList } from 'unified'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import 'katex/dist/katex.min.css'
import { Check, Code2, Copy } from 'lucide-react'
import { normalizeMathDelimiters } from './math-normalize'
import { rehypeStreamFresh, type StreamCursor } from './rehype-stream-fresh'
import { useStreamingText } from './use-streaming-text'

interface CodeBlockProps {
  language: string | null
  rawCode: string
  children: ReactNode
}

function CodeBlock({ language, rawCode, children }: CodeBlockProps): React.JSX.Element {
  const [copied, setCopied] = useState(false)

  const handleCopy = (): void => {
    void navigator.clipboard.writeText(rawCode).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    })
  }

  return (
    <div className="my-3 overflow-hidden rounded-card border border-hairline bg-subtle/60">
      <div className="flex items-center justify-between border-b border-hairline px-3.5 py-2 text-caption text-fg-secondary select-none">
        <span className="inline-flex items-center gap-1.5 font-mono">
          <Code2 className="h-3.5 w-3.5 text-fg-muted" />
          {language || 'text'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-chip px-1.5 py-0.5 text-caption text-fg-secondary transition-colors hover:bg-hover hover:text-fg"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-success" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre className="m-0 overflow-x-auto bg-transparent px-3.5 py-3 font-mono text-code text-fg">
        {children}
      </pre>
    </div>
  )
}

function extractText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(extractText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return extractText(node.props.children)
  return ''
}

const REMARK_PLUGINS: PluggableList = [remarkGfm, remarkMath]
const BASE_REHYPE_PLUGINS: PluggableList = [
  [rehypeKatex, { strict: false }],
  [rehypeHighlight, { detect: false, ignoreMissing: true }]
]

// 组件映射提升到模块级，避免每次渲染生成新函数引用导致 CodeBlock、表格和链接卸载重挂载。
const MARKDOWN_COMPONENTS: Components = {
  span: function MarkdownSpan({ node, children, ...props }) {
    const Ref = useContext(FileReferenceContext)
    const raw = node?.properties['data-local-ref']
    return Ref && typeof raw === 'string' ? (
      <Ref raw={raw}>{children}</Ref>
    ) : (
      <span {...props}>{children}</span>
    )
  },
  a({ href, children, ...props }) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
        {children}
      </a>
    )
  },
  table({ children, ...props }) {
    return (
      <div className="my-3 overflow-hidden rounded-card border border-hairline">
        <div className="overflow-x-auto">
          <table {...props}>{children}</table>
        </div>
      </div>
    )
  },
  pre({ children }) {
    let language: string | null = null
    if (isValidElement<{ className?: string; children?: ReactNode }>(children)) {
      const match = /language-([\w-]+)/.exec(children.props.className || '')
      language = match ? match[1] : null
    }
    const rawCode = extractText(children).replace(/\n$/, '')
    return (
      <CodeBlock language={language} rawCode={rawCode}>
        {children}
      </CodeBlock>
    )
  }
}

export const MarkdownRenderer = memo(function MarkdownRenderer({
  content,
  streaming = false
}: {
  content: string
  /** 正在流式输出：逐字推进并淡入新增字符。完成后平滑收尾，不触发全量重绘。 */
  streaming?: boolean
}): React.JSX.Element {
  const refs = !!useContext(FileReferenceContext) && !streaming
  const visible = useStreamingText(content, streaming)
  const normalized = useMemo(() => normalizeMathDelimiters(visible), [visible])
  // 流式结束时保留同一插件链和游标，避免移除 rehypeStreamFresh 触发同步全量重解析与淡入中断。
  const [streamed, setStreamed] = useState(streaming)
  if (streaming && !streamed) setStreamed(true)
  const [cursor] = useState<StreamCursor>(() => ({ freshFrom: 0, renderedLength: 0 }))
  const rehypePlugins = useMemo<PluggableList>(() => {
    const plugins = [...BASE_REHYPE_PLUGINS]
    if (refs) plugins.push(rehypeFileReferences)
    if (streamed) plugins.push([rehypeStreamFresh, cursor])
    return plugins
  }, [streamed, cursor, refs])
  const rendered = useMemo(
    () => (
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={rehypePlugins}
        components={MARKDOWN_COMPONENTS}
      >
        {normalized}
      </ReactMarkdown>
    ),
    [normalized, rehypePlugins]
  )

  return <div className="tewio-prose">{rendered}</div>
})
