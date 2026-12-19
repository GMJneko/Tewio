/** 对候选路径只做轻量核实。文件正文在点击时才读取。 */
import { useEffect, useState } from 'react'
import { FileTypeIcon } from '@renderer/ui/FileTypeIcon'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { useSessionStore } from '@renderer/stores/session-store'
import { openTab } from '@renderer/stores/sidebar-store'
import { fileName } from '@shared/inspector'
import { parseReference, type ReferenceProps } from '@renderer/ui/markdown/file-references'

const inflight = new Map<string, Promise<boolean>>()
function exists(path: string, base?: string): Promise<boolean> {
  const key = JSON.stringify([base, path])
  const current = inflight.get(key)
  if (current) return current
  const pending = desktop()
    .resolveFile(path, base)
    .then((result) => result.ok)
    .finally(() => inflight.delete(key))
  inflight.set(key, pending)
  return pending
}

export function FileReference({ raw, children }: ReferenceProps): React.JSX.Element {
  const dir = useSessionStore((s) => s.activeWorkspaceDir)
  const base = dir ?? undefined
  const parsed = parseReference(raw)
  const path = parsed?.path
  const [checked, setChecked] = useState<{ path: string; base?: string; error?: string }>()
  useEffect(() => {
    if (!path) return
    let current = true
    void exists(path, base).then(
      (ok) => {
        if (current && ok) setChecked({ path, base })
      },
      (error) => {
        if (current) setChecked({ path, base, error: String(error) })
      }
    )
    return () => {
      current = false
    }
  }, [base, path])
  if (!parsed || !checked || checked.path !== path || checked.base !== base) return <>{children}</>
  if (checked.error) return <span title={checked.error}>{children}</span>
  const label = typeof children === 'string' && children !== raw ? children : fileName(parsed.path)
  const suffix = parsed.line ? ':' + parsed.line : ''
  return (
    <button
      type="button"
      title={raw}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        openTab({ kind: 'file', ...parsed, baseDir: base })
      }}
      className="mx-px inline-flex max-w-full cursor-pointer items-center gap-1 rounded-chip bg-subtle px-1.5 py-0.5 align-[-0.18em] font-mono text-code leading-[1.3] font-normal text-prose-link no-underline transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus-ring"
    >
      <FileTypeIcon name={parsed.path} />
      <span className="inline-flex min-w-0 translate-y-px items-baseline">
        <span className="truncate">{label}</span>
        {suffix && !label.endsWith(suffix) && (
          <span className="shrink-0 text-fg-muted">{suffix}</span>
        )}
      </span>
    </button>
  )
}
