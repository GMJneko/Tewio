/** 设置只用 Runtime 的响应更新。局部写入避免用过期的其他字段覆盖磁盘。 */
import { create } from 'zustand'
import type { LocalSettingsResponse, LocalSettingsUpdate } from '@renderer/sdk/runtime-types'
import { isConnected, requireClient } from './connection-store'

interface SettingsState {
  settings: LocalSettingsResponse | null
  settingsError: string | null
  refreshSettings: () => Promise<void>
  saveSettings: (update: LocalSettingsUpdate) => Promise<void>
}

export const useSettingsStore = create<SettingsState>((set) => {
  let revision = 0
  return {
    settings: null,
    settingsError: null,
    refreshSettings: async () => {
      const client = requireClient()
      const request = ++revision
      try {
        const settings = await client.getSettings()
        if (isConnected(client) && request === revision) set({ settings, settingsError: null })
      } catch (error) {
        if (isConnected(client) && request === revision) set({ settingsError: String(error) })
      }
    },
    saveSettings: async (update) => {
      const client = requireClient()
      const settings = await client.updateSettings(update)
      if (!isConnected(client)) throw Error('运行时连接已变更，请重新检查设置')
      revision++
      set({ settings, settingsError: null })
    }
  }
})
