import type { ExtensionRunner, ResourceLoader } from '@earendil-works/pi-coding-agent'
import type { CommandInfo } from '@tewio/protocol'

const compact: CommandInfo = {
    name: 'compact',
    description: '压缩对话上下文，可附加摘要要求',
    source: 'builtin'
}

/** 解析 /compact 命令，返回包含可选摘要要求的请求对象。其他输入返回 null。 */
export function compactRequest(text: string) {
    const [name] = text.split(/\s/, 1)
    if (name !== `/${compact.name}`) return null
    return { instructions: text.slice(name.length).trim() || undefined }
}

/** 返回按调用名去重的 Slash 命令列表。重名时按内置命令、Extension、Skill、Prompt Template 的顺序取第一项。 */
export function listPiCommands(runner: ExtensionRunner, loader: ResourceLoader): CommandInfo[] {
    const commands = new Map<string, CommandInfo>()
    const add = (command: CommandInfo) => {
        if (!commands.has(command.name)) commands.set(command.name, command)
    }
    add(compact)
    for (const { invocationName, description } of runner.getRegisteredCommands()) {
        add({ name: invocationName, description, source: 'extension' })
    }
    for (const { name, description } of loader.getSkills().skills) {
        add({ name: `skill:${name}`, description, source: 'skill' })
    }
    for (const { name, description } of loader.getPrompts().prompts) {
        add({ name, description, source: 'prompt' })
    }
    return [...commands.values()]
}
