/** 供应商变更后从同一连接重新获取目录。刷新失败保留上次结果并单独显示错误。 */
import { create } from 'zustand'
import type { RuntimeClient } from '@renderer/sdk/runtime-client'
import type { ProviderInfo } from '@renderer/sdk/runtime-types'
import { isConnected, requireClient } from './connection-store'
import { useSettingsStore } from './settings-store'

interface ProvidersState extends Pick<
  RuntimeClient,
  | 'connectProvider'
  | 'disconnectProvider'
  | 'upsertCustomProvider'
  | 'deleteCustomProvider'
  | 'upsertProviderCustomModel'
  | 'deleteProviderCustomModel'
  | 'discoverModels'
> {
  providers: ProviderInfo[]
  providersError: string | null
  refreshProviders: () => Promise<void>
  reloadProviders: () => Promise<void>
}

export const useProvidersStore = create<ProvidersState>((set, get) => {
  let sequence = 0
  async function mutate<T>(op: (client: RuntimeClient) => Promise<T>): Promise<T> {
    const client = requireClient()
    const result = await op(client)
    if (!isConnected(client)) throw Error('运行时连接已变更，请重新检查供应商')
    await Promise.all([get().refreshProviders(), useSettingsStore.getState().refreshSettings()])
    if (!isConnected(client)) throw Error('运行时连接已变更，请重新检查供应商')
    return result
  }
  return {
    providers: [],
    providersError: null,
    refreshProviders: async () => {
      const client = requireClient()
      const request = ++sequence
      try {
        const providers = await client.listProviders()
        if (isConnected(client) && request === sequence) set({ providers, providersError: null })
      } catch (error) {
        if (isConnected(client) && request === sequence) set({ providersError: String(error) })
      }
    },
    reloadProviders: async () => {
      const client = requireClient()
      const providers = await client.reloadProviders()
      if (!isConnected(client)) throw Error('运行时连接已变更，请重新加载')
      sequence++
      set({ providers, providersError: null })
      await useSettingsStore.getState().refreshSettings()
    },
    connectProvider: (...args) => mutate((c) => c.connectProvider(...args)),
    disconnectProvider: (...args) => mutate((c) => c.disconnectProvider(...args)),
    upsertCustomProvider: (...args) => mutate((c) => c.upsertCustomProvider(...args)),
    deleteCustomProvider: (...args) => mutate((c) => c.deleteCustomProvider(...args)),
    upsertProviderCustomModel: (...args) => mutate((c) => c.upsertProviderCustomModel(...args)),
    deleteProviderCustomModel: (...args) => mutate((c) => c.deleteProviderCustomModel(...args)),
    discoverModels: async (body) => {
      const client = requireClient()
      const models = await client.discoverModels(body)
      if (!isConnected(client)) throw Error('运行时连接已变更，请重新获取模型')
      return models
    }
  }
})
