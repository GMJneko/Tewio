import { cn } from './cn'

/**
 * Shared visual tokens/classes for all popup menus in Tewio Desktop
 * (DropdownMenu, future ContextMenu, SlashMenu, etc.).
 * Backed by `--menu-*` and `--shadow-menu` variables in `tokens.css`.
 */
export const MENU_CLASSES = {
  surface:
    'tewio-menu z-50 space-y-0.5 rounded-menu bg-menu concentric-p-1.5 text-menu-ink shadow-menu outline-none [-webkit-font-smoothing:auto] select-none',
  itemBase:
    'flex min-h-8 cursor-pointer items-center justify-between gap-4 rounded-nested px-2.5 py-1.5 text-ui outline-none transition-colors duration-100 data-[highlighted]:bg-menu-hover',
  itemDefault: 'text-menu-ink',
  itemMuted: 'text-menu-ink-muted data-[highlighted]:text-menu-ink',
  subTriggerOpen: 'data-[state=open]:bg-menu-hover',
  icon: 'flex h-4 w-4 shrink-0 items-center justify-center text-menu-icon',
  check: 'h-4 w-4 shrink-0 text-menu-ink',
  label: 'px-2.5 pb-1 pt-1.5 text-caption font-normal text-fg-secondary',
  separator: 'mx-2 my-1 h-px bg-menu-separator'
} as const

export function menuItemClass(muted = false, className?: string): string {
  return cn(
    MENU_CLASSES.itemBase,
    muted ? MENU_CLASSES.itemMuted : MENU_CLASSES.itemDefault,
    className
  )
}
