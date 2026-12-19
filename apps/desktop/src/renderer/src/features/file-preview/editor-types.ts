import type { SidebarTab } from '@shared/inspector'

export type FileTab = Extract<SidebarTab, { kind: 'file' }>
export type Mode = 'source' | 'document' | 'split' | 'preview'
export interface EditorProps {
  tab: FileTab
  text: string
  editable: boolean
  onChange: (value: string) => void
}
