import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { McpServerConfig } from '@earendil-works/pi-coding-agent'
import { StdioTransport, StreamableHttpTransport } from '@earendil-works/pi-mcp'

function expandHome(path: string) {
    if (path === '~') return homedir()
    return path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
}

/** 为手动检测和 Pi 会话创建相同的 MCP 传输。凭据按字面传入，不继承宿主凭据。 */
export function createMcpTransport(config: McpServerConfig, workspace: string) {
    if ('url' in config) {
        return new StreamableHttpTransport({
            url: config.url,
            headers: config.headers,
            // 跨地址跳转可能把自定义认证头发送到另一个服务。
            fetch: (url, options) => fetch(url, { ...options, redirect: 'error' })
        })
    }

    const env: Record<string, string> = {}
    for (const key of [
        'PATH',
        'HOME',
        'USER',
        'LOGNAME',
        'LANG',
        'TMPDIR',
        'TEMP',
        'TMP',
        'USERPROFILE',
        'SYSTEMROOT',
        'PATHEXT',
        'APPDATA',
        'LOCALAPPDATA'
    ]) {
        const value = process.env[key]
        if (value !== undefined) env[key] = value
    }
    return new StdioTransport({
        command: expandHome(config.command),
        args: config.args?.map(expandHome),
        cwd: resolve(workspace, expandHome(config.cwd ?? '.')),
        inheritEnv: false,
        env: { ...env, ...config.env },
        // Pi 会把 stderr 尾部拼进连接异常，不能保留可能含密钥的诊断数据。
        maxStderrBytes: 0
    })
}
