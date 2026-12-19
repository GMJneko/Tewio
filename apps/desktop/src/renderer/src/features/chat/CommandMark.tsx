import { FileText, Minimize2, Puzzle, Sparkles } from 'lucide-react'
import type { CommandInfo } from '@renderer/sdk/runtime-types'

const icons = { builtin: Minimize2, extension: Puzzle, prompt: FileText, skill: Sparkles }

export function CommandIcon({
  source,
  className
}: {
  source: CommandInfo['source']
  className: string
}): React.JSX.Element {
  const Icon = icons[source]
  return <Icon className={className} strokeWidth={1.65} aria-hidden />
}

/** 标记可执行的命令。保留完整调用名供悬停查看，Skill 只显示名称。 */
export function CommandMark({ name, source }: CommandInfo): React.JSX.Element {
  return (
    <span title={`/${name}`} className="font-medium text-prose-link">
      <CommandIcon source={source} className="mr-1 inline-block size-[1.1em] align-[-0.17em]" />
      {source === 'skill' ? name.slice('skill:'.length) : name}
    </span>
  )
}
