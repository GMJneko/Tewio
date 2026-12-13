import { cn } from './cn'

const MENU_SURFACE_BASE =
  'z-50 space-y-0.5 rounded-menu bg-menu concentric-p-1.5 text-menu-ink shadow-menu outline-none [-webkit-font-smoothing:auto] select-none'

/**
 * Shared visual tokens/classes for all popup menus in Tewio Desktop
 * (DropdownMenu, ContextMenu, Select, MultiSelect, Popover, SlashMenu).
 * Backed by `--menu-*` and `--shadow-menu` variables in `tokens.css`.
 */
export const MENU_CLASSES = {
  surface: `tewio-menu ${MENU_SURFACE_BASE}`,
  contextSurface: `tewio-context-menu ${MENU_SURFACE_BASE}`,
  itemBase:
    'flex min-h-8 cursor-pointer items-center justify-between gap-4 rounded-nested px-2.5 py-1.5 text-ui outline-none transition-colors duration-100 data-[highlighted]:bg-menu-hover data-[disabled]:cursor-default data-[disabled]:opacity-40',
  itemDefault: 'text-menu-ink',
  itemMuted: 'text-menu-ink-muted data-[highlighted]:text-menu-ink',
  itemDanger: 'text-danger',
  subTriggerOpen: 'data-[state=open]:bg-menu-hover',
  icon: 'flex h-4 w-4 shrink-0 items-center justify-center text-menu-icon',
  iconDanger: 'flex h-4 w-4 shrink-0 items-center justify-center text-danger',
  check: 'h-4 w-4 shrink-0 text-menu-ink',
  label: 'px-2.5 pb-1 pt-1.5 text-caption font-normal text-fg-secondary',
  separator: 'mx-2.5 my-1.5 h-px bg-menu-separator'
} as const

export function menuItemClass(muted = false, className?: string, danger = false): string {
  return cn(
    MENU_CLASSES.itemBase,
    danger ? MENU_CLASSES.itemDanger : muted ? MENU_CLASSES.itemMuted : MENU_CLASSES.itemDefault,
    className
  )
}
