import { createContext, useEffect, useMemo, useState } from 'react'
import { slashCommandToken } from '@tewio/protocol'
import type { CommandInfo } from '@renderer/sdk/runtime-types'
import { useConnectionStore } from '@renderer/stores/connection-store'
import { useSessionStore } from '@renderer/stores/session-store'

interface Catalog {
  commands: CommandInfo[]
  error?: string
}

export const CommandCatalog = createContext<Catalog | undefined>(undefined)

/** 补全、参数编辑和临时气泡共用一次查询。换工作区、切换运行状态或重新输入 / 时刷新。 */
export function useCommandCatalog(workspace: string | null): Catalog | undefined {
  const client = useConnectionStore((s) => s.client)
  const running = useSessionStore((s) =>
    s.isStreaming && !s.outgoingPrompt ? s.activeSessionId : null
  )
  const enabled = useSessionStore((s) => {
    const text = s.outgoingPrompt?.user.text || s.drafts[s.activeSessionId ?? '']?.text
    return !!text && !!slashCommandToken(text)
  })
  const request = useMemo(
    () => (enabled && client ? { client, workspace, running } : null),
    [enabled, client, workspace, running]
  )
  const [catalog, setCatalog] = useState<Catalog & { request: typeof request }>()
  useEffect(() => {
    if (!request) return
    let current = true
    request.client.listCommands(request.workspace, request.running).then(
      (commands) => {
        if (current) setCatalog({ request, commands })
      },
      (error) => {
        if (current) setCatalog({ request, commands: [], error: String(error) })
      }
    )
    return () => {
      current = false
    }
  }, [request])
  return catalog?.request === request ? catalog : undefined
}
