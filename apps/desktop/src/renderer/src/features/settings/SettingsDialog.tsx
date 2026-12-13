import { useEffect } from 'react'
import { Dialog } from 'radix-ui'
import { Cpu, SlidersHorizontal, Sparkles, Terminal, X, type LucideIcon } from 'lucide-react'
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { useWorkbenchStore, type SettingsTab } from '@renderer/stores/workbench-store'
import { cn } from '@renderer/ui/cn'
import { CrossfadeView } from '@renderer/ui/CrossfadeView'
import { preventPointerCloseAutoFocus } from '@renderer/ui/focus'
import { ScrollArea } from '@renderer/ui/ScrollArea'
import { GeneralSection } from './GeneralSection'
import { ModelsSection } from './ModelsSection'
import { RuntimeSection } from './RuntimeSection'
import { SkillsSection } from './SkillsSection'

interface SettingsNavItem {
  id: SettingsTab
  label: string
  icon: LucideIcon
}

const NAV_ITEMS: readonly SettingsNavItem[] = [
  { id: 'general', label: '通用与工作区', icon: SlidersHorizontal },
  { id: 'models', label: '模型与供应商', icon: Cpu },
  { id: 'skills', label: 'Skills', icon: Sparkles },
  { id: 'runtime', label: '运行时与诊断', icon: Terminal }
]

/**
 * 全局工作台设置弹窗（支持 ⌘,/Ctrl+, 快捷键开关）：
 * 采用全屏轻压暗 + 高斯模糊遮罩，以及「顶栏 + 左侧分类导航 + 右侧独立滚动内容区」的双栏布局。
 */
export function SettingsDialog(): React.JSX.Element {
  const open = useWorkbenchStore((s) => s.settingsOpen)
  const setOpen = useWorkbenchStore((s) => s.setSettingsOpen)
  const tab = useWorkbenchStore((s) => s.settingsTab)
  const setTab = useWorkbenchStore((s) => s.setSettingsTab)

  const connection = useRuntimeStore((s) => s.connection)
  const providers = useRuntimeStore((s) => s.providers)

  // 注册全局 ⌘,/Ctrl+, 快捷键用于快速开关设置弹窗
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key === ',') {
        e.preventDefault()
        setOpen(!useWorkbenchStore.getState().settingsOpen)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setOpen])

  const connectedSourceCount = providers.filter((p) => p.connected).length
  const statusDotClass =
    connection?.status === 'ready' || connection?.status === 'attached'
      ? 'bg-success'
      : connection?.status === 'error'
        ? 'bg-danger'
        : 'bg-warning'

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="tewio-overlay fixed inset-0 z-50 bg-black/22 backdrop-blur-[10px]" />
        <Dialog.Content
          onCloseAutoFocus={preventPointerCloseAutoFocus}
          className="tewio-dialog fixed left-1/2 top-1/2 z-50 flex h-[min(85vh,700px)] w-[min(92vw,960px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-card bg-canvas shadow-dialog focus:outline-none"
        >
          <Dialog.Description className="sr-only">
            配置工作台偏好、模型 Profile、技能扫描目录与本地运行时诊断信息。
          </Dialog.Description>

          {/* 顶部标题栏：应用标识 + 标题 + 关闭按钮 */}
          <div className="flex h-[56px] shrink-0 items-center justify-between border-b border-hairline bg-sidebar/80 px-5 select-none">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-caption font-semibold text-accent-fg">
                T
              </div>
              <Dialog.Title className="text-heading font-semibold text-fg">设置</Dialog.Title>
            </div>

            <Dialog.Close
              aria-label="关闭设置"
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-hover hover:text-fg"
            >
              <X className="h-4 w-4" strokeWidth={1.8} />
            </Dialog.Close>
          </div>

          {/* 双栏主体：左侧设置分类导航 + 右侧内容画布 */}
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <aside className="flex w-[216px] shrink-0 flex-col justify-between border-r border-hairline bg-sidebar p-3 select-none">
              <nav aria-label="设置分类" className="space-y-1">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon
                  const active = tab === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTab(item.id)}
                      className={cn(
                        'flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-ui transition-all',
                        active
                          ? 'bg-surface font-medium text-fg shadow-tab ring-1 ring-hairline'
                          : 'text-fg-secondary hover:bg-hover hover:text-fg'
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon
                          className={cn(
                            'h-4 w-4 shrink-0',
                            active ? 'text-fg' : 'text-fg-secondary'
                          )}
                          strokeWidth={1.75}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>

                      {item.id === 'models' && connectedSourceCount > 0 && (
                        <span className="shrink-0 rounded-full bg-subtle px-1.5 text-caption text-fg-muted">
                          {connectedSourceCount}
                        </span>
                      )}

                      {item.id === 'runtime' && (
                        <span
                          className={cn('h-2 w-2 shrink-0 rounded-full', statusDotClass)}
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  )
                })}
              </nav>

              <div className="border-t border-hairline px-2 pt-3 text-caption text-fg-muted">
                <div className="flex items-center gap-1.5">
                  <span className={cn('h-1.5 w-1.5 rounded-full', statusDotClass)} />
                  <span className="truncate font-mono">pi-coding-agent</span>
                </div>
                <div className="mt-1 truncate opacity-80">~/.tewio/tewio.db</div>
              </div>
            </aside>

            <CrossfadeView
              activeKey={tab}
              value={tab}
              className="flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas"
              surfaceClassName="bg-canvas"
              render={(activeTab) => (
                <ScrollArea
                  className="flex-1"
                  contentClassName="mx-auto w-full max-w-[680px] px-7 py-6"
                >
                  {activeTab === 'general' && <GeneralSection />}
                  {activeTab === 'models' && <ModelsSection />}
                  {activeTab === 'skills' && <SkillsSection />}
                  {activeTab === 'runtime' && <RuntimeSection />}
                </ScrollArea>
              )}
            />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
