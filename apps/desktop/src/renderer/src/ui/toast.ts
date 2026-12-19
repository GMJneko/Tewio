import { create } from 'zustand'

export interface ToastMessage {
  id: number
  kind: 'success' | 'error'
  text: string
}

export const useToasts = create<ToastMessage[]>(() => [])
let nextId = 0

/** 相同反馈保留原来的位置，换用新 ID 重置计时，避免旧通知退场时移除新通知。 */
function show(kind: ToastMessage['kind'], text: string): void {
  const message = { id: ++nextId, kind, text }
  useToasts.setState((items) => {
    const duplicate = items.find((item) => item.kind === kind && item.text === text)
    return duplicate
      ? items.map((item) => (item === duplicate ? message : item))
      : [...items, message]
  }, true)
}

/** 用于无需后续操作的临时反馈，需重试或修复的错误应保留在原位置。 */
export const toast = {
  success: (text: string): void => show('success', text),
  error: (error: unknown): void =>
    show('error', error instanceof Error ? error.message : String(error))
}
