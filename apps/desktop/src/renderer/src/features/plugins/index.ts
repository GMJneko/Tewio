import { Puzzle } from 'lucide-react'
import type { PageContribution } from '@renderer/shell/contracts'
import { PluginsPage } from './PluginsPage'

export const pluginsPageContribution: PageContribution = {
  id: 'plugins',
  title: '插件',
  icon: Puzzle,
  placement: 'sidebar-primary',
  order: 40,
  when: ({ mode }) => mode === 'local',
  Component: PluginsPage
}
