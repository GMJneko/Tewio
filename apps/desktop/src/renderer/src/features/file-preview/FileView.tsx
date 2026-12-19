/** 标签独立视图。切换会话不刷新快照，原始换行与 BOM 在写回时还原。 */
import { lazy, Suspense, useLayoutEffect, useState } from 'react'
import {
  Eye,
  Code2,
  PanelsTopLeft,
  Check,
  Copy,
  Loader2,
  Type,
  RefreshCw,
  LockKeyhole,
  X,
  FileClock
} from 'lucide-react'
import { FileTypeIcon } from '@renderer/ui/FileTypeIcon'
import {
  useDocuments,
  editor,
  refreshDocument,
  editDocument,
  discardDraft,
  flushDocument
} from '@renderer/stores/document-store'
import type { SidebarViewProps } from '@renderer/shell/contracts'
import { HtmlPreview } from './HtmlPreview'
import type { Mode, FileTab, EditorProps } from './editor-types'
import { cn } from '@renderer/ui/cn'
import './editors.css'
const SourceEditor = lazy(() => import('./SourceEditor').then((m) => ({ default: m.SourceEditor })))
const MarkdownEditor = lazy(() =>
  import('./MarkdownEditor').then((m) => ({ default: m.MarkdownEditor }))
)

const modes = new WeakMap<FileTab, Mode>()
const controls = {
  source: { name: '源码', Icon: Code2 },
  document: { name: '预览', Icon: Eye },
  split: { name: '分栏', Icon: PanelsTopLeft },
  preview: { name: '预览', Icon: Eye }
} as const
export function FileView({ tab }: SidebarViewProps): React.JSX.Element | null {
  return tab.kind === 'file' ? <TextFile tab={tab} /> : null
}

function TextFile({ tab }: { tab: FileTab }): React.JSX.Element | null {
  const { fileKey: key, id } = tab
  const doc = useDocuments((state) => state.get(key))
  const snapshot = doc?.snapshots.get(id)
  const owner = !!doc && editor(doc) === id
  const stale = !!snapshot && snapshot.version !== doc?.diskVersion
  const draft = owner ? doc?.draft : undefined
  const error = owner ? doc?.error : undefined
  const editable = owner && !doc?.frozen && (!stale || draft !== undefined)
  const source = draft ?? snapshot?.text ?? ''
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const markdown = /\.(md|markdown|mdx)$/i.test(key)
  const html = /\.html?$/i.test(key)
  const available: Mode[] = markdown
    ? ['document', 'source']
    : html
      ? ['preview', 'source', 'split']
      : []
  const [mode, setMode] = useState<Mode>(
    () =>
      modes.get(tab) ?? (tab.jump ? 'source' : markdown ? 'document' : html ? 'preview' : 'source')
  )
  const [previous, setPrevious] = useState(tab)
  if (previous !== tab) {
    setPrevious(tab)
    if (tab.jump) setMode('source')
  }
  useLayoutEffect(() => {
    modes.set(tab, mode)
  }, [tab, mode])
  const [readError, setReadError] = useState('')
  const [copied, setCopied] = useState(false)
  const [formatting, setFormatting] = useState(false)
  const [reading, setReading] = useState(false)
  const [noticeDismissed, dismissNotice] = useState(false)
  const updated = stale && draft === undefined
  const notice = updated || (!owner && !noticeDismissed)
  if (!snapshot || !doc) return null
  const discard = (): void => {
    if (window.confirm('放弃未保存的修改？此操作无法撤销。')) {
      discardDraft(key, id)
      void refresh(true)
    }
  }
  const refresh = async (confirmed = false): Promise<void> => {
    if (!confirmed && draft !== undefined && !window.confirm('放弃未保存的修改并重新读取文件？'))
      return
    setReadError('')
    setReading(true)
    try {
      await refreshDocument(key, id, true)
    } catch (e) {
      setReadError(String(e))
    } finally {
      setReading(false)
    }
  }
  const props: EditorProps = {
    tab,
    text,
    editable: editable && !reading,
    onChange(value) {
      const newline = snapshot.text.match(/\r\n?|\n/)?.[0] ?? '\n'
      editDocument(
        key,
        id,
        (snapshot.text.startsWith('\uFEFF') ? '\uFEFF' : '') + value.replace(/\n/g, newline)
      )
    }
  }
  const copyPath = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(key)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch (err) {
      setReadError(String(err))
    }
  }
  const iconButton =
    'inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-control text-fg-secondary transition-colors hover:bg-hover hover:text-fg disabled:cursor-default disabled:opacity-40'
  return (
    <>
      <div className="@container flex shrink-0 items-center justify-between gap-2 border-b border-hairline bg-surface px-3 py-1.5">
        <div
          title={key}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-caption text-fg-secondary"
        >
          <FileTypeIcon name={key} className="size-3.5" />
          <span className="truncate font-mono" dir="rtl">
            <bdi dir="ltr">{tab.displayPath}</bdi>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 text-caption">
          {!owner ? (
            <span
              title="该文件正在被其他会话编辑，当前仅可预览"
              className="inline-flex items-center gap-1 rounded-chip bg-subtle px-1.5 py-0.5 text-fg-muted"
            >
              <LockKeyhole className="size-3" />
              只读
            </span>
          ) : error ? (
            <span className="text-danger">未保存</span>
          ) : doc.saving ? (
            <span className="inline-flex items-center gap-1 text-fg-muted">
              <Loader2 className="size-3 animate-spin" />
              保存中
            </span>
          ) : draft !== undefined ? (
            <span className="inline-flex items-center gap-1 text-fg-muted">
              <span className="size-1.5 rounded-full bg-warning" />
              待保存
            </span>
          ) : doc.saved && !stale ? (
            <span className="inline-flex items-center gap-1 text-success">
              <Check className="size-3.5" />
              <span className="hidden @[360px]:inline">已保存</span>
            </span>
          ) : null}
          {mode === 'document' && editable && (
            <button
              type="button"
              title="格式工具"
              aria-pressed={formatting}
              className={cn(iconButton, formatting && 'bg-active text-fg')}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setFormatting(!formatting)}
            >
              <Type className="size-3.5" strokeWidth={1.75} />
            </button>
          )}
          {available.length > 0 && (
            <div
              className="inline-flex items-center rounded-control bg-subtle concentric-p-0.5 text-caption"
              role="group"
              aria-label="文件视图"
            >
              {available.map((value) => {
                const { name, Icon } = controls[value]
                return (
                  <button
                    key={value}
                    title={name}
                    aria-label={name}
                    type="button"
                    aria-pressed={value === mode}
                    onClick={() => setMode(value)}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1 rounded-nested px-2 py-0.5 font-medium transition-colors',
                      value === mode
                        ? 'bg-surface text-fg shadow-tab'
                        : 'text-fg-secondary hover:text-fg'
                    )}
                  >
                    <Icon className="size-3.5" strokeWidth={1.75} />
                    <span className="hidden @[360px]:inline">{name}</span>
                  </button>
                )
              })}
            </div>
          )}
          <button
            type="button"
            title={copied ? '已复制路径' : '复制文件路径'}
            aria-label="复制文件路径"
            className={iconButton}
            onClick={() => void copyPath()}
          >
            {copied ? (
              <Check className="size-3.5 text-success" />
            ) : (
              <Copy className="size-3.5" strokeWidth={1.75} />
            )}
          </button>
          <button
            type="button"
            disabled={reading || doc.saving}
            title="从磁盘重新加载"
            className={iconButton}
            onClick={() => void refresh()}
          >
            <RefreshCw className={cn('size-3.5', reading && 'animate-spin')} strokeWidth={1.75} />
          </button>
        </div>
      </div>
      {(readError || error) && (
        <div role="alert" className="px-3 py-2 text-ui text-danger">
          {readError || error?.message}
          {error && (
            <>
              <button className="ml-2 underline" onClick={() => void flushDocument(key)}>
                重试保存
              </button>
              <button className="ml-2 underline" onClick={discard}>
                放弃修改并刷新
              </button>
            </>
          )}
        </div>
      )}
      <div
        className="relative flex min-h-0 flex-1 flex-col"
        onKeyDownCapture={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
            event.preventDefault()
            if (editable && !reading) void flushDocument(key)
          }
        }}
      >
        <Suspense fallback={<div className="p-4 text-ui text-fg-muted">正在打开文件…</div>}>
          {mode === 'document' && <MarkdownEditor {...props} formatting={formatting} />}
          {(mode === 'source' || mode === 'split') && <SourceEditor {...props} />}
          {mode === 'split' && (
            <div className="flex shrink-0 items-center gap-1.5 border-y border-hairline bg-subtle px-3 py-1 text-caption text-fg-muted">
              <Eye className="size-3.5" />
              实时预览
            </div>
          )}
          {(mode === 'preview' || mode === 'split') && <HtmlPreview text={text} />}
        </Suspense>
        {notice && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center px-3"
            role="status"
            aria-live="polite"
          >
            <div
              key={updated ? 'updated' : 'locked'}
              className="tewio-fade-in-soft pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-full bg-surface py-1.5 pr-1.5 pl-3.5 text-ui text-fg shadow-menu"
            >
              {updated ? (
                <>
                  <FileClock className="size-4 shrink-0 text-brand" strokeWidth={1.8} />
                  <span className="font-medium">文件已更新</span>
                  <button
                    className="ml-1 inline-flex shrink-0 items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-label font-medium text-accent-fg transition-opacity hover:opacity-80 disabled:opacity-60"
                    disabled={reading}
                    title="当前文件内容已被修改，点击刷新"
                    onClick={() => {
                      dismissNotice(true)
                      void refresh()
                    }}
                  >
                    <RefreshCw className={reading ? 'size-3.5 animate-spin' : 'size-3.5'} />
                    刷新
                  </button>
                </>
              ) : (
                <>
                  <LockKeyhole className="size-4 shrink-0 text-fg-muted" strokeWidth={1.8} />
                  <span className="text-fg-secondary">其他会话正在编辑，仅可预览</span>
                  <button
                    title="关闭只读提示"
                    className="rounded-full p-1.5 text-fg-muted hover:bg-hover hover:text-fg"
                    onClick={() => dismissNotice(true)}
                  >
                    <X className="size-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  )
}
