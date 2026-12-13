import { useEffect, useState } from 'react'
import { FolderPlus, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import type { SkillInfo } from '@renderer/sdk/runtime-types'
import { useRuntimeStore } from '@renderer/stores/runtime-store'
import { useWorkbenchStore } from '@renderer/stores/workbench-store'
import { cn } from '@renderer/ui/cn'
import { buildSettingsUpdateWithSkills } from '@renderer/sdk/model-format'

const SOURCE_LABELS: Record<SkillInfo['source'], string> = {
  workspace: '工作区',
  global: '全局',
  configured: '自定义',
  package: '插件包',
  builtin: '内置'
}

/** 设置页「Skills」分区：管理 ~/.tewio/settings.json 中的自定义 Skill 扫描目录并展示当前已发现的 SKILL.md。 */
export function SkillsSection(): React.JSX.Element {
  const settings = useRuntimeStore((s) => s.settings)
  const skills = useRuntimeStore((s) => s.skills)
  const skillsError = useRuntimeStore((s) => s.skillsError)
  const saveSettings = useRuntimeStore((s) => s.saveSettings)
  const refreshSkills = useRuntimeStore((s) => s.refreshSkills)
  const selectedWorkspaceDir = useWorkbenchStore((s) => s.selectedWorkspaceDir)

  const [saving, setSaving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  const configuredPaths = settings?.skills ?? []

  useEffect(() => {
    void refreshSkills(selectedWorkspaceDir)
  }, [selectedWorkspaceDir, refreshSkills])

  const handleRefresh = async (): Promise<void> => {
    setRefreshing(true)
    try {
      await refreshSkills(selectedWorkspaceDir)
    } finally {
      setRefreshing(false)
    }
  }

  const updateConfiguredSkills = async (nextPaths: string[], successMsg: string): Promise<void> => {
    setSaving(true)
    setFeedback(null)
    try {
      const payload = buildSettingsUpdateWithSkills(settings, nextPaths)
      await saveSettings(payload)
      await refreshSkills(selectedWorkspaceDir)
      if (!useRuntimeStore.getState().skillsError) setFeedback({ kind: 'ok', text: successMsg })
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setSaving(false)
    }
  }

  const handleAddSkillDir = async (): Promise<void> => {
    const dir = await window.tewioDesktop.pickWorkspaceDirectory()
    if (!dir) return
    if (configuredPaths.includes(dir)) {
      setFeedback({ kind: 'ok', text: '该技能目录已在配置列表中' })
      return
    }
    await updateConfiguredSkills([...configuredPaths, dir], '已添加自定义技能目录并刷新列表')
  }

  const handleRemoveSkillDir = async (target: string): Promise<void> => {
    await updateConfiguredSkills(
      configuredPaths.filter((item) => item !== target),
      '已移除自定义技能目录'
    )
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-heading font-semibold text-fg">Skills</h2>
          <p className="mt-1 text-caption text-fg-secondary">
            管理附加技能目录，优先级：工作区 `.agents/skills/` &gt; 全局 `~/.tewio/skills/` &gt;
            自定义目录 &gt; 插件包 &gt; 内置技能。
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-control border border-card bg-surface px-3 text-ui font-medium text-fg transition-colors hover:bg-hover disabled:opacity-50"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
            <span>刷新</span>
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleAddSkillDir()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-control bg-accent px-3.5 text-ui font-medium text-accent-fg transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <FolderPlus className="h-3.5 w-3.5" strokeWidth={1.85} />
            <span>添加目录</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={cn(
            'tewio-fade-in-soft flex items-center justify-between gap-3 rounded-panel border px-3.5 py-2 text-ui',
            feedback.kind === 'ok'
              ? 'border-success/25 bg-success/6 text-success'
              : 'border-danger/25 bg-danger/6 text-danger'
          )}
        >
          <span className="select-text">{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-caption opacity-70 hover:opacity-100"
          >
            关闭
          </button>
        </div>
      )}

      {/* Configured skill directories */}
      <section className="rounded-card border border-card bg-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-ui font-semibold text-fg">
            自定义技能扫描目录（{configuredPaths.length}）
          </h3>
          <span className="font-mono text-caption text-fg-muted">settings.skills</span>
        </div>

        {configuredPaths.length === 0 ? (
          <div className="mt-3 rounded-panel border border-dashed border-card bg-sidebar/60 py-5 text-center text-ui text-fg-muted">
            暂未添加额外扫描目录，默认自动扫描 `~/.tewio/skills/` 与当前工作区 `.agents/skills/`
          </div>
        ) : (
          <div className="mt-3 space-y-2">
            {configuredPaths.map((dir) => (
              <div
                key={dir}
                className="flex items-center justify-between gap-3 rounded-panel border border-hairline bg-canvas px-3 py-2"
              >
                <span className="min-w-0 truncate font-mono text-code text-fg select-text">
                  {dir}
                </span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleRemoveSkillDir(dir)}
                  title="移除目录"
                  className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-control text-fg-muted transition-colors hover:bg-danger/10 hover:text-danger disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Discovered skills list */}
      <section className="rounded-card border border-card bg-surface p-4">
        <div className="flex items-center gap-2 text-ui font-semibold text-fg">
          <Sparkles className="h-4 w-4 text-fg-secondary" strokeWidth={1.7} />
          <span>已发现技能{!skillsError && `（${skills.length}）`}</span>
        </div>

        {skillsError ? (
          <p role="alert" className="mt-3 text-ui text-danger break-all select-text">
            {skillsError}
          </p>
        ) : skills.length === 0 ? (
          <div className="mt-3 rounded-panel border border-dashed border-card bg-sidebar/60 py-6 text-center text-ui text-fg-muted">
            当前未发现可用技能
          </div>
        ) : (
          <div className="mt-3 space-y-2">
            {skills.map((skill) => (
              <div
                key={skill.name}
                className="rounded-panel border border-hairline bg-subtle/40 px-3.5 py-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-code font-medium text-fg select-text">
                    {skill.name}
                  </span>
                  <span className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-caption text-fg-secondary ring-1 ring-hairline">
                    {SOURCE_LABELS[skill.source]}
                  </span>
                </div>
                {skill.description && (
                  <p className="mt-1 text-caption text-fg-secondary">{skill.description}</p>
                )}
                <div className="mt-1 truncate font-mono text-caption text-fg-muted select-text">
                  {skill.path}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
