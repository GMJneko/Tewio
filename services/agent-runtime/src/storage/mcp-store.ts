import { McpServerSchema, type McpServer } from '@tewio/protocol'
import { InvalidInputError } from '../shared/errors.ts'
import { readJsonFile, writeJsonFileAtomic } from './json-file.ts'

/** 本机服务配置与凭据原子写入同一份私有文件。读取失败时不把原始内容带进错误响应。 */
export class McpStore {
    constructor(private readonly path: string) {}

    load(): McpServer[] {
        try {
            const raw = readJsonFile(this.path)
            if (raw === undefined) return []
            return McpServerSchema.array().parse(raw)
        } catch (cause) {
            throw new InvalidInputError(
                '无法读取 mcp.json，请检查文件格式和访问权限',
                'invalid_mcp_config',
                { cause }
            )
        }
    }

    save(servers: McpServer[]): void {
        writeJsonFileAtomic(this.path, servers)
    }
}
