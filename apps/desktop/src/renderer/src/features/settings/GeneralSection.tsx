import { toast } from '@renderer/ui/toast'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { useComposerPrefsStore } from '@renderer/stores/composer-prefs-store'
import {
  useLayoutStore,
  DEFAULT_RIGHT_PANEL_WIDTH,
  DEFAULT_SIDEBAR_WIDTH,
  type InspectorMode
} from '@renderer/stores/layout-store'
import { useWorkspaceStore } from '@renderer/stores/workspace-store'
import { Folder, FolderPlus, RotateCcw, Trash2 } from 'lucide-react'
import type { ThinkingLevel } from '@renderer/sdk/runtime-types'
import { cn } from '@renderer/ui/cn'

function baseName(dirPath: string): string {
  const parts = dirPath.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || dirPath
}

const THINKING_PRESETS: Array<{ value: ThinkingLevel | null; label: string }> = [
  { value: null, label: '默认' },
  { value: 'off', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
  { value: 'xhigh', label: '极高' },
  { value: 'max', label: 'Max' }
]

const INSPECTOR_MODES: Array<{ value: InspectorMode; label: string }> = [
  { value: 'floating', label: '悬浮卡片' },
  { value: 'panel', label: '右侧边栏' },
  { value: 'closed', label: '隐藏' }
]

/** 设置页「通用与工作区」分区：管理默认推理档位、已保存工作区列表与面板布局尺寸。 */
export function GeneralSection(): React.JSX.Element {
  const selectedThinkingLevel = useComposerPrefsStore((s) => s.selectedThinkingLevel)
  const setSelectedThinkingLevel = useComposerPrefsStore((s) => s.setSelectedThinkingLevel)

  const savedWorkspaces = useWorkspaceStore((s) => s.savedWorkspaces)
  const selectedWorkspaceDir = useWorkspaceStore((s) => s.selectedWorkspaceDir)
  const addWorkspace = useWorkspaceStore((s) => s.addWorkspace)
  const removeWorkspace = useWorkspaceStore((s) => s.removeWorkspace)
  const setSelectedWorkspace = useWorkspaceStore((s) => s.setSelectedWorkspace)

  const inspectorMode = useLayoutStore((s) => s.inspectorMode)
  const setInspectorMode = useLayoutStore((s) => s.setInspectorMode)
  const sidebarWidth = useLayoutStore((s) => s.sidebarWidth)
  const setSidebarWidth = useLayoutStore((s) => s.setSidebarWidth)
  const rightPanelWidth = useLayoutStore((s) => s.rightPanelWidth)
  const setRightPanelWidth = useLayoutStore((s) => s.setRightPanelWidth)

  const isDefaultLayout =
    sidebarWidth === DEFAULT_SIDEBAR_WIDTH && rightPanelWidth === DEFAULT_RIGHT_PANEL_WIDTH

  const handleAddWorkspace = async (): Promise<void> => {
    const dir = await desktop().pickWorkspaceDirectory()
    if (dir) addWorkspace(dir)
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-heading font-semibold text-fg">通用与工作区</h2>
        <p className="mt-1 text-caption text-fg-secondary">
          配置默认推理偏好、项目工作区目录与界面布局。
        </p>
      </div>

      {/* Default conversation preferences */}
      <section className="overflow-hidden rounded-card border border-card bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div>
            <div className="text-ui font-medium text-fg">默认推理强度</div>
            <div className="mt-0.5 text-caption text-fg-muted">
              作为输入框的默认推理档位，发起任务前仍可随时临时切换。
            </div>
          </div>
          <div className="inline-flex rounded-panel bg-subtle concentric-p-1">
            {THINKING_PRESETS.map((opt) => {
              const active = selectedThinkingLevel === opt.value
              return (
                <button
                  key={String(opt.value)}
                  type="button"
                  onClick={() => setSelectedThinkingLevel(opt.value)}
                  className={cn(
                    'h-7 cursor-pointer rounded-nested px-2.5 text-ui transition-all',
                    active
                      ? 'bg-surface font-medium text-fg shadow-2xs'
                      : 'text-fg-secondary hover:text-fg'
                  )}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {/* Saved Workspaces */}
      <section className="rounded-card border border-card bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-ui font-semibold text-fg">
              项目工作区（{savedWorkspaces.length}）
            </h3>
            <p className="mt-0.5 text-caption text-fg-muted">
              移除工作区仅从侧边栏列表中清除，不会删除本机文件。
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleAddWorkspace().catch(toast.error)}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-control border border-card bg-surface px-3 text-ui font-medium text-fg transition-colors hover:bg-hover"
          >
            <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>添加目录</span>
          </button>
        </div>

        {savedWorkspaces.length === 0 ? (
          <div className="mt-3 rounded-panel border border-dashed border-card bg-sidebar/60 py-6 text-center text-ui text-fg-muted">
            暂未添加本地项目目录
          </div>
        ) : (
          <div className="mt-3 space-y-2">
            {savedWorkspaces.map((dir) => {
              const isSelected = selectedWorkspaceDir === dir
              return (
                <div
                  key={dir}
                  className={cn(
                    'group flex items-center justify-between gap-3 rounded-panel border px-3 py-2 transition-colors',
                    isSelected
                      ? 'border-accent/25 bg-subtle/70'
                      : 'border-hairline bg-canvas hover:border-card'
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Folder className="h-4 w-4 shrink-0 text-fg-secondary" strokeWidth={1.7} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-ui font-medium text-fg">
                          {baseName(dir)}
                        </span>
                        {isSelected && (
                          <span className="shrink-0 rounded-full bg-accent px-2 py-0.5 text-caption font-medium text-accent-fg">
                            当前选中
                          </span>
                        )}
                      </div>
                      <div className="truncate font-mono text-caption text-fg-muted select-text">
                        {dir}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {!isSelected && (
                      <button
                        type="button"
                        onClick={() => setSelectedWorkspace(dir)}
                        className="cursor-pointer rounded-control px-2 py-1 text-caption text-fg-secondary opacity-0 transition-all group-hover:opacity-100 hover:bg-hover hover:text-fg focus-visible:opacity-100"
                      >
                        设为当前
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeWorkspace(dir)}
                      title="从工作区列表移除"
                      className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-control text-fg-muted transition-colors hover:bg-danger/10 hover:text-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {/* Layout preferences */}
      <section className="overflow-hidden rounded-card border border-card bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div>
            <div className="text-ui font-medium text-fg">右侧栏布局</div>
            <div className="mt-0.5 text-caption text-fg-muted">
              切换悬浮概览和右侧栏，保留已打开的标签。
            </div>
          </div>
          <div className="inline-flex rounded-panel bg-subtle concentric-p-1">
            {INSPECTOR_MODES.map((opt) => {
              const active = inspectorMode === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setInspectorMode(opt.value)}
                  className={cn(
                    'h-7 cursor-pointer rounded-nested px-2.5 text-ui transition-all',
                    active
                      ? 'bg-surface font-medium text-fg shadow-2xs'
                      : 'text-fg-secondary hover:text-fg'
                  )}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline px-4 py-3.5">
          <div>
            <div className="text-ui font-medium text-fg">面板尺寸</div>
            <div className="mt-0.5 font-mono text-caption text-fg-muted">
              左侧栏 {sidebarWidth}px · 右侧详情栏 {rightPanelWidth}px
            </div>
          </div>
          <button
            type="button"
            disabled={isDefaultLayout}
            onClick={() => {
              setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)
              setRightPanelWidth(DEFAULT_RIGHT_PANEL_WIDTH)
            }}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-control border border-card bg-surface px-3 text-ui font-medium text-fg transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>恢复默认尺寸</span>
          </button>
        </div>
      </section>
    </div>
  )
}
