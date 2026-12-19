import type { AgentSession, ExtensionRunner, ResourceLoader } from '@earendil-works/pi-coding-agent'
import { matchSlashCommand, type CommandInfo, type UserInput } from '@tewio/protocol'
import { InvalidInputError } from '../../shared/errors.ts'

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

/** 返回本轮可用的 Slash 命令列表。Pi 手动压缩会中止当前轮次，因此运行中隐藏 /compact。 */
export function activeCommands(agent: AgentSession) {
    return listPiCommands(agent.extensionRunner, agent.resourceLoader).filter(
        (command) => command.source !== 'builtin'
    )
}

/** 按本轮目录确认命令来源，在接受请求前拒绝不支持图片的命令和模型。 */
export function prepareInput(agent: AgentSession, { text, images }: UserInput): UserInput {
    const commandSource = text.startsWith('/')
        ? matchSlashCommand(text, activeCommands(agent))?.source
        : undefined
    if (images?.length) {
        if (compactRequest(text) || commandSource === 'extension') {
            throw new InvalidInputError('此命令不支持附带图片')
        }
        if (!agent.model?.input.includes('image')) {
            throw new InvalidInputError('当前模型不支持图片，请选择支持图片的模型')
        }
    }
    return { text, images, commandSource }
}
