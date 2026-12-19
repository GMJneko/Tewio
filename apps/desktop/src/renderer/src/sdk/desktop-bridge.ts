/** 获取 Preload 注入的窄接口，避免在组件内直接访问 Electron。 */
import type { TewioDesktopBridge } from '@shared/ipc-contracts'
export function desktop(): TewioDesktopBridge {
  return window.tewioDesktop
}
