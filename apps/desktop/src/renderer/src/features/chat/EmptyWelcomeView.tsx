import { useEffect, useState } from 'react'
import { DropdownMenu } from 'radix-ui'
import { ChevronDown, Folder, FolderPlus, GitBranch, Laptop } from 'lucide-react'
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { useSessionStore } from '@renderer/stores/session-store'
import { useWorkbenchStore } from '@renderer/stores/workbench-store'
import { MenuContent, MenuItem, MenuSeparator } from '@renderer/ui/Menu'
import { ComposerCard } from './ComposerCard'

function baseName(dirPath: string): string {
  const parts = dirPath.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || dirPath
}

/**
 * Clean centered welcome page with flush double-layer composer tray and live workspace strip.
 */
export function EmptyWelcomeView(): React.JSX.Element {
  const [branchState, setBranchState] = useState<{ dir: string | null; branch: string | null }>({
    dir: null,
    branch: null
  })

  const savedWorkspaces = useWorkbenchStore((s) => s.savedWorkspaces)
  const selectedWorkspaceDir = useWorkbenchStore((s) => s.selectedWorkspaceDir)
  const addWorkspace = useWorkbenchStore((s) => s.addWorkspace)
  const setSelectedWorkspace = useWorkbenchStore((s) => s.setSelectedWorkspace)

  const runtimeError = useRuntimeStore((s) => s.error)
  const restartSidecar = useRuntimeStore((s) => s.restartSidecar)
  const sessionError = useSessionStore((s) => s.error)
  const clearError = useSessionStore((s) => s.clearError)

  useEffect(() => {
    if (!selectedWorkspaceDir) return
    let cancelled = false
    void window.tewioDesktop
      .getGitSummary(selectedWorkspaceDir)
      .then((res) => {
        if (!cancelled) {
          setBranchState({ dir: selectedWorkspaceDir, branch: res.isGitRepo ? res.branch : null })
        }
      })
      .catch(() => {
        if (!cancelled) setBranchState({ dir: selectedWorkspaceDir, branch: null })
      })
    return () => {
      cancelled = true
    }
  }, [selectedWorkspaceDir])

  const activeBranch =
    selectedWorkspaceDir && branchState.dir === selectedWorkspaceDir ? branchState.branch : null

  const handlePickDir = async (): Promise<void> => {
    const dir = await window.tewioDesktop.pickWorkspaceDirectory()
    if (dir) {
      addWorkspace(dir)
      clearError()
    }
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 pb-16">
      <div className="w-full max-w-[760px]">
        {/* Welcome title */}
        <div className="mb-8 text-center">
          <h1 className="tewio-hero-title inline-block text-display font-semibold tracking-[0.06em]">
            一起探索无限可能
          </h1>
        </div>

        {/* Runtime or validation error banner */}
        {(runtimeError || sessionError) && (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-panel border border-danger-border bg-danger-subtle px-3.5 py-2 text-ui text-danger">
            <span className="select-text">{sessionError || runtimeError}</span>
            {runtimeError && (
              <button
                type="button"
                onClick={() => void restartSidecar()}
                className="shrink-0 rounded-chip border border-danger-border-strong bg-surface px-2.5 py-0.5 text-caption font-medium hover:bg-danger-hover"
              >
                重试连接
              </button>
            )}
          </div>
        )}

        {/* Flush double-layer tray: white ComposerCard aligned edge-to-edge on top/left/right, soft gray strip below */}
        <div className="rounded-composer bg-subtle/80">
          <ComposerCard />

          {/* Recessed context strip: 📁 project · 💻 本地 · ⎇ branch */}
          <div className="concentric-inset-3 flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-ui text-fg">
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild>
                <button
                  type="button"
                  className="group inline-flex max-w-[260px] cursor-pointer items-center gap-1.5 rounded-nested px-2 py-1 text-left text-fg transition-colors hover:bg-black/[0.06] data-[state=open]:bg-black/[0.08]"
                >
                  <Folder className="h-4 w-4 shrink-0 text-fg" strokeWidth={1.7} />
                  <span className="truncate font-normal">
                    {selectedWorkspaceDir ? baseName(selectedWorkspaceDir) : '选择项目目录'}
                  </span>
                  <ChevronDown className="tewio-chevron h-3.5 w-3.5 shrink-0 text-fg group-data-[state=open]:rotate-180" />
                </button>
              </DropdownMenu.Trigger>
              <MenuContent align="start" className="min-w-[268px] max-w-[380px]">
                {savedWorkspaces.map((dir) => (
                  <MenuItem
                    key={dir}
                    icon={<Folder className="h-4 w-4" strokeWidth={1.65} />}
                    label={baseName(dir)}
                    description={dir}
                    selected={selectedWorkspaceDir === dir}
                    onSelect={() => {
                      setSelectedWorkspace(dir)
                      clearError()
                    }}
                  />
                ))}
                {savedWorkspaces.length > 0 && <MenuSeparator />}
                <MenuItem
                  icon={<FolderPlus className="h-4 w-4" strokeWidth={1.65} />}
                  label="浏览并添加本地目录..."
                  onSelect={() => void handlePickDir()}
                />
              </MenuContent>
            </DropdownMenu.Root>

            <span className="inline-flex items-center gap-1.5 text-fg">
              <Laptop className="h-4 w-4 text-fg" strokeWidth={1.7} />
              <span>本地</span>
            </span>

            {activeBranch && (
              <span className="inline-flex items-center gap-1.5 text-ui text-fg">
                <GitBranch className="h-3.5 w-3.5 text-fg" strokeWidth={1.7} />
                <span>{activeBranch}</span>
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
