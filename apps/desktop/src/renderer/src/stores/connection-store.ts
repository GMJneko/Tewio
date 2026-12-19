/** 每次连接拥有独立的 RuntimeClient，以实例标识请求所属的连接。 */
import { create } from 'zustand'
import { desktop } from '@renderer/sdk/desktop-bridge'
import { RuntimeClient } from '@renderer/sdk/runtime-client'
import type { RuntimeConnectionInfo } from '@shared/ipc-contracts'

interface ConnectionState {
  connection: RuntimeConnectionInfo | null
  client: RuntimeClient | null
  error: string | null
  initializing: boolean
  initialize: () => Promise<void>
  restartSidecar: () => Promise<void>
}

export const useConnectionStore = create<ConnectionState>((set, get) => {
  async function connect(load: () => Promise<RuntimeConnectionInfo>): Promise<void> {
    if (get().initializing) return
    set({ initializing: true, connection: null, client: null, error: null })
    try {
      const connection = await load()
      if (
        !connection.baseUrl ||
        (connection.status !== 'ready' && connection.status !== 'attached')
      ) {
        set({ connection, error: connection.error ?? '无法连接本地 Agent Runtime' })
        return
      }
      set({ connection, client: new RuntimeClient(connection) })
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) })
    } finally {
      set({ initializing: false })
    }
  }
  return {
    connection: null,
    client: null,
    error: null,
    initializing: false,
    initialize: async () => {
      if (!get().client) await connect(() => desktop().getRuntimeConnection())
    },
    restartSidecar: () => connect(() => desktop().restartSidecar())
  }
})

export function requireClient(): RuntimeClient {
  const client = useConnectionStore.getState().client
  if (!client) throw Error('本地 Runtime 尚未就绪')
  return client
}

export function isConnected(client: RuntimeClient): boolean {
  return useConnectionStore.getState().client === client
}
