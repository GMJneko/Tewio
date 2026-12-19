/** 个人偏好按领域持久化。首次升级将旧的独立字段迁到同一份版本化快照。 */
import { createJSONStorage, type StateStorage } from 'zustand/middleware'

const storage: StateStorage = {
  getItem: (key) => (typeof window === 'undefined' ? null : window.localStorage.getItem(key)),
  setItem: (key, value) => {
    if (typeof window !== 'undefined' && window.localStorage)
      window.localStorage.setItem(key, value)
  },
  removeItem: (key) => {
    if (typeof window !== 'undefined' && window.localStorage) window.localStorage.removeItem(key)
  }
}

export function preferences<T>(
  domain: string,
  readPrevious: (read: (key: string) => string | null) => T
) {
  const name = 'tewio.' + domain
  return {
    name,
    version: 1,
    storage: createJSONStorage<T>(() => ({
      ...storage,
      getItem(key) {
        const current = storage.getItem(key)
        if (current !== null || typeof window === 'undefined') return current
        const keys: string[] = []
        const state = readPrevious((field) => {
          const old = 'tewio.desktop.' + field
          const value = window.localStorage.getItem(old)
          if (value !== null) keys.push(old)
          return value
        })
        if (!keys.length) return null
        const snapshot = JSON.stringify({ version: 1, state })
        storage.setItem(key, snapshot)
        for (const old of keys) storage.removeItem(old)
        return snapshot
      }
    }))
  }
}
