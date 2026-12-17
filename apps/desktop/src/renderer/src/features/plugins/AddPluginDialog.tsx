import { useState } from 'react'
import { Dialog } from 'radix-ui'
import { FileCode2, FolderOpen, LoaderCircle, X } from 'lucide-react'
import type { PluginInstall } from '@renderer/sdk/runtime-types'
import { cn } from '@renderer/ui/cn'
import { preventPointerCloseAutoFocus } from '@renderer/ui/focus'

interface AddPluginDialogProps {
  open: boolean
  install: (input: PluginInstall) => Promise<void>
  close: () => void
}

/** 收集 Plugin 的 npm 来源或本地路径，展示代码执行权限提示，用户确认后提交安装请求。 */
export function AddPluginDialog({ open, install, close }: AddPluginDialogProps): React.JSX.Element {
  const [kind, setKind] = useState<PluginInstall['kind']>('npm')
  const [source, setSource] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function pick(type: 'file' | 'directory'): Promise<void> {
    setError('')
    try {
      const path = await window.tewioDesktop.pickPluginSource(type)
      if (path) setSource(path)
    } catch (err) {
      setError(String(err))
    }
  }

  async function submit(): Promise<void> {
    setPending(true)
    setError('')
    try {
      await install({ kind, source })
      close()
    } catch (err) {
      setError(String(err))
      setPending(false)
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && !pending && close()}>
      <Dialog.Portal>
        <Dialog.Overlay className="tewio-overlay" />
        <Dialog.Content
          className="tewio-dialog h-fit max-h-[90vh] w-[490px] overflow-y-auto bg-surface p-5 text-ui text-fg"
          onCloseAutoFocus={(event) => {
            preventPointerCloseAutoFocus(event)
            // 等 Radix 退场结束后再清空表单，避免淡出时闪回 npm 页签。
            setKind('npm')
            setSource('')
            setError('')
            setPending(false)
          }}
        >
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-heading font-semibold">添加插件</Dialog.Title>
            <Dialog.Close
              disabled={pending}
              aria-label="关闭"
              className="rounded-control p-1 hover:bg-hover"
            >
              <X className="size-4" />
            </Dialog.Close>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (source.trim() && !pending) void submit()
            }}
          >
            <fieldset disabled={pending} className="mt-4 flex min-w-0 flex-col gap-4">
              <div className="flex rounded-panel bg-subtle concentric-p-1">
                {(['npm', 'local'] as const).map((option) => (
                  <button
                    type="button"
                    key={option}
                    aria-pressed={kind === option}
                    onClick={() => {
                      if (option === kind) return
                      setKind(option)
                      setSource('')
                      setError('')
                    }}
                    className={cn(
                      'flex-1 rounded-nested py-1.5',
                      kind === option && 'bg-surface shadow-sm'
                    )}
                  >
                    {option === 'npm' ? 'npm 安装' : '本地插件'}
                  </button>
                ))}
              </div>
              {kind === 'npm' ? (
                <label className="space-y-2">
                  <span>npm 包名或 Pi 安装命令</span>
                  <input
                    value={source}
                    onChange={(event) => setSource(event.target.value)}
                    placeholder="pi install npm:pi-extensions"
                    spellCheck={false}
                    className="block w-full rounded-control border border-card bg-canvas px-3 py-2 font-mono text-code focus:border-accent focus:outline-none"
                  />
                  <span className="text-caption text-fg-muted">
                    需要本机已安装 npm。指定版本时请输入「包名@版本」。
                  </span>
                </label>
              ) : (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void pick('file')}
                      className="inline-flex items-center gap-2 rounded-control border border-card px-3 py-2 hover:bg-hover"
                    >
                      <FileCode2 className="size-4" />
                      选择 .ts / .js 文件
                    </button>
                    <button
                      type="button"
                      onClick={() => void pick('directory')}
                      className="inline-flex items-center gap-2 rounded-control border border-card px-3 py-2 hover:bg-hover"
                    >
                      <FolderOpen className="size-4" />
                      选择插件目录
                    </button>
                  </div>
                  {source && <p className="font-mono text-code break-all select-text">{source}</p>}
                  <p className="text-caption text-fg-muted">
                    直接引用原路径，不复制文件或安装本地依赖。
                  </p>
                </div>
              )}
              <Dialog.Description className="rounded-panel bg-subtle p-3 leading-relaxed text-fg-secondary">
                仅安装可信来源。安装和运行插件可在本机执行代码，访问文件与会话数据。扩展、技能和提示词模板默认启用，Pi
                终端专属界面不受支持。
              </Dialog.Description>
              {error && (
                <p role="alert" className="text-danger break-all select-text">
                  {error}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Dialog.Close type="button" className="rounded-control px-3 py-1.5 hover:bg-hover">
                  取消
                </Dialog.Close>
                <button
                  disabled={!source.trim()}
                  className="inline-flex items-center gap-2 rounded-control bg-accent px-3 py-1.5 text-accent-fg disabled:opacity-50"
                >
                  {pending && <LoaderCircle className="size-4 animate-spin" />}
                  {pending ? '正在安装…' : '确认安装'}
                </button>
              </div>
            </fieldset>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
