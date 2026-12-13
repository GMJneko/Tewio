import { create } from 'zustand'
import type { RuntimeConnectionInfo } from '@shared/ipc-contracts'
import { RuntimeClient } from '@renderer/sdk/runtime-client'
import type {
  CustomProviderInput,
  CustomProviderModel,
  DiscoveredModel,
  DiscoverModelsRequest,
  LocalSettingsResponse,
  LocalSettingsUpdate,
  ProviderInfo,
  SkillInfo
} from '@renderer/sdk/runtime-types'

interface RuntimeStoreState {
  connection: RuntimeConnectionInfo | null
  client: RuntimeClient | null
  settings: LocalSettingsResponse | null
  providers: ProviderInfo[]
  skills: SkillInfo[]
  skillsError: string | null
  initializing: boolean
  error: string | null

  initialize: () => Promise<void>
  restartSidecar: () => Promise<void>
  refreshMetadata: (workspaceDir?: string | null) => Promise<void>
  refreshProviders: () => Promise<void>
  reloadProviders: () => Promise<void>
  refreshSkills: (workspaceDir?: string | null) => Promise<void>
  saveSettings: (update: LocalSettingsUpdate) => Promise<LocalSettingsResponse>
  connectProvider: (providerId: string, apiKey: string) => Promise<ProviderInfo>
  disconnectProvider: (providerId: string) => Promise<void>
  upsertCustomProvider: (providerId: string, input: CustomProviderInput) => Promise<ProviderInfo>
  deleteCustomProvider: (providerId: string) => Promise<void>
  upsertProviderCustomModel: (
    providerId: string,
    model: CustomProviderModel
  ) => Promise<ProviderInfo>
  deleteProviderCustomModel: (providerId: string, modelId: string) => Promise<ProviderInfo>
  discoverModels: (body: DiscoverModelsRequest) => Promise<DiscoveredModel[]>
}

/** 获取 preload 注入的桌面桥；在普通浏览器（如静态预览）中不存在时给出明确提示。 */
function requireDesktopBridge(): Window['tewioDesktop'] {
  if (!window.tewioDesktop) {
    throw new Error('当前不在 Electron 环境中（preload 未注入），请通过桌面应用启动')
  }
  return window.tewioDesktop
}

// 工作区切换和 Plugin 变更都会触发 Skill 刷新，旧请求的结果和错误都不能覆盖最新列表。
let skillsRequest = 0

export const useRuntimeStore = create<RuntimeStoreState>((set, get) => ({
  connection: null,
  client: null,
  settings: null,
  providers: [],
  skills: [],
  skillsError: null,
  initializing: false,
  error: null,

  initialize: async () => {
    if (get().initializing) return
    set({ initializing: true, error: null })
    try {
      const conn = await requireDesktopBridge().getRuntimeConnection()
      if (conn.status === 'error' || !conn.baseUrl) {
        set({
          connection: conn,
          client: null,
          initializing: false,
          error: conn.error ?? '无法连接本地 Agent Runtime'
        })
        return
      }
      const client =
        get().client ?? new RuntimeClient({ baseUrl: conn.baseUrl, authToken: conn.authToken })
      client.configure({ baseUrl: conn.baseUrl, authToken: conn.authToken })
      set({ connection: conn, client })
      await get().refreshMetadata()
      set({ initializing: false })
    } catch (err) {
      set({
        initializing: false,
        error: err instanceof Error ? err.message : String(err)
      })
    }
  },

  restartSidecar: async () => {
    set({ initializing: true, error: null })
    try {
      const conn = await requireDesktopBridge().restartSidecar()
      if (conn.status === 'error' || !conn.baseUrl) {
        set({
          connection: conn,
          initializing: false,
          error: conn.error ?? '重启本地 Agent Runtime 失败'
        })
        return
      }
      const client =
        get().client ?? new RuntimeClient({ baseUrl: conn.baseUrl, authToken: conn.authToken })
      client.configure({ baseUrl: conn.baseUrl, authToken: conn.authToken })
      set({ connection: conn, client })
      await get().refreshMetadata()
      set({ initializing: false })
    } catch (err) {
      set({
        initializing: false,
        error: err instanceof Error ? err.message : String(err)
      })
    }
  },

  refreshMetadata: async (workspaceDir) => {
    const client = get().client
    if (!client) return
    const [settings, providers] = await Promise.all([
      client.getSettings().catch(() => null),
      client.listProviders().catch(() => []),
      get().refreshSkills(workspaceDir)
    ])
    set({ settings, providers, error: null })
  },

  reloadProviders: async () => {
    const client = get().client
    if (!client) throw new Error('运行时未连接')
    const providers = await client.reloadProviders()
    const settings = await client.getSettings()
    set({ providers, settings })
  },

  refreshProviders: async () => {
    const client = get().client
    if (!client) return
    const providers = await client.listProviders().catch(() => [])
    set({ providers })
  },

  refreshSkills: async (workspaceDir) => {
    const client = get().client
    if (!client) return
    const request = ++skillsRequest
    try {
      const skills = await client.listSkills(workspaceDir)
      if (request === skillsRequest) set({ skills, skillsError: null })
    } catch (err) {
      if (request === skillsRequest) set({ skillsError: String(err) })
    }
  },

  saveSettings: async (update: LocalSettingsUpdate) => {
    const client = get().client
    if (!client) {
      throw new Error('本地 Runtime 尚未就绪')
    }
    const saved = await client.updateSettings(update)
    set({ settings: saved })
    return saved
  },

  connectProvider: async (providerId: string, apiKey: string) => {
    const client = get().client
    if (!client) {
      throw new Error('本地 Runtime 尚未就绪')
    }
    const updated = await client.connectProvider(providerId, apiKey)
    const providers = await client.listProviders().catch(() => {
      const current = get().providers
      const exists = current.some((p) => p.id === updated.id)
      return exists
        ? current.map((p) => (p.id === updated.id ? updated : p))
        : [updated, ...current]
    })
    set({ providers })
    return updated
  },

  disconnectProvider: async (providerId: string) => {
    const client = get().client
    if (!client) {
      throw new Error('本地 Runtime 尚未就绪')
    }
    await client.disconnectProvider(providerId)
    const [settings, providers] = await Promise.all([
      client.getSettings().catch(() => get().settings),
      client.listProviders().catch(() => get().providers)
    ])
    set({ settings, providers })
  },

  upsertCustomProvider: async (providerId: string, input: CustomProviderInput) => {
    const client = get().client
    if (!client) {
      throw new Error('本地 Runtime 尚未就绪')
    }
    const updated = await client.upsertCustomProvider(providerId, input)
    const [settings, providers] = await Promise.all([
      client.getSettings().catch(() => get().settings),
      client.listProviders().catch(() => {
        const current = get().providers
        const exists = current.some((p) => p.id === updated.id)
        return exists
          ? current.map((p) => (p.id === updated.id ? updated : p))
          : [updated, ...current]
      })
    ])
    set({ settings, providers })
    return updated
  },

  deleteCustomProvider: async (providerId: string) => {
    const client = get().client
    if (!client) {
      throw new Error('本地 Runtime 尚未就绪')
    }
    await client.deleteCustomProvider(providerId)
    const [settings, providers] = await Promise.all([
      client.getSettings().catch(() => get().settings),
      client.listProviders().catch(() => get().providers.filter((p) => p.id !== providerId))
    ])
    set({ settings, providers })
  },

  upsertProviderCustomModel: async (providerId: string, model: CustomProviderModel) => {
    const client = get().client
    if (!client) {
      throw new Error('本地 Runtime 尚未就绪')
    }
    const updated = await client.upsertProviderCustomModel(providerId, model)
    const providers = await client
      .listProviders()
      .catch(() => get().providers.map((p) => (p.id === updated.id ? updated : p)))
    set({ providers })
    return updated
  },

  deleteProviderCustomModel: async (providerId: string, modelId: string) => {
    const client = get().client
    if (!client) {
      throw new Error('本地 Runtime 尚未就绪')
    }
    const updated = await client.deleteProviderCustomModel(providerId, modelId)
    const [settings, providers] = await Promise.all([
      client.getSettings().catch(() => get().settings),
      client
        .listProviders()
        .catch(() => get().providers.map((p) => (p.id === updated.id ? updated : p)))
    ])
    set({ settings, providers })
    return updated
  },

  discoverModels: async (body: DiscoverModelsRequest) => {
    const client = get().client
    if (!client) {
      throw new Error('本地 Runtime 尚未就绪')
    }
    return client.discoverModels(body)
  }
}))
