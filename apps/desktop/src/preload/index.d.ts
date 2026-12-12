import type { TewioDesktopBridge } from '@shared/ipc-contracts'

declare global {
  interface Window {
    tewioDesktop: TewioDesktopBridge
  }
}
