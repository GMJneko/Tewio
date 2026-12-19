import type { BrowserPage } from './ipc-contracts'
/** 只传递打开意图与资源标识。视图由 bootstrap 注册，标签 ID 在窗口内唯一。 */
export type OpenTarget =
  | { kind: 'file'; path: string; line?: number; baseDir?: string }
  | { kind: 'workspace' | 'diff' | 'browser' }

export type SidebarTab = { id: string } & (
  | { kind: 'file'; fileKey: string; displayPath: string; jump?: { line: number } }
  | { kind: 'workspace' | 'diff' }
  | { kind: 'browser'; page?: BrowserPage }
  | { kind: 'side-chat'; messageId: string; excerpt: string }
)

export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path
}
