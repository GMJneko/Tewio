import { createContext, useContext } from 'react'
import { useStore, type StoreApi } from 'zustand'
import { useSessionStore } from '@renderer/stores/session-store'
import type { SessionStoreState } from '@renderer/stores/session/state'

/** 默认连接主对话。侧栏提供自己的 store，所有聊天组件都在所在视图内读写。 */
export const ChatStore = createContext<StoreApi<SessionStoreState>>(useSessionStore)

export function useChatStore<T>(selector: (state: SessionStoreState) => T): T {
  return useStore(useContext(ChatStore), selector)
}
