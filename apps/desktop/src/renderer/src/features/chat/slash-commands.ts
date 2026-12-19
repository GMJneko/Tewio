import type { CommandInfo, UserInput } from '@renderer/sdk/runtime-types'
import { slashCommandToken } from '@tewio/protocol'

/** 仅分离已确认的命令，保留参数的空格、换行和路径。 */
export function splitCommand({ text, commandSource }: UserInput) {
  if (!commandSource) return { text }
  const token = slashCommandToken(text)
  return {
    command: { name: token.slice(1), source: commandSource },
    text: text.slice(token.length)
  }
}

/**
 * 提取输入开头的 Slash 命令，返回光标前的名称前缀和完整命令名的结束位置。
 * 输入未以单个 / 开头，或光标不在命令名内时返回 null。
 */
export function extractSlashQuery(
  text: string,
  caret: number
): { query: string; replaceEnd: number } | null {
  const replaceEnd = slashCommandToken(text).length
  return caret < 1 || caret > replaceEnd ? null : { query: text.slice(1, caret), replaceEnd }
}

/** 筛选 Slash 命令，按完整名称、名称前缀、名称子串、说明子串的匹配顺序返回结果。 */
export function filterSlashCommands(commands: CommandInfo[], query: string): CommandInfo[] {
  if (!query) return commands
  const term = query.toLowerCase()
  const groups: [CommandInfo[], CommandInfo[], CommandInfo[], CommandInfo[]] = [[], [], [], []]
  for (const command of commands) {
    const name = command.name.toLowerCase()
    if (name === term) groups[0].push(command)
    else if (name.startsWith(term)) groups[1].push(command)
    else if (name.includes(term)) groups[2].push(command)
    else if (command.description?.toLowerCase().includes(term)) groups[3].push(command)
  }
  return groups.flat()
}

/** 补全命令名并保留已有参数，返回新文本和光标位置。光标紧跟命令名后的第一个空格。 */
export function applySlashCommand(
  text: string,
  name: string,
  replaceEnd: number
): { text: string; caret: number } {
  const suffix = text.slice(replaceEnd)
  const space = suffix.startsWith(' ') ? '' : ' '
  return { text: `/${name}${space}${suffix}`, caret: name.length + 2 }
}
