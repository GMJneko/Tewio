import type { ComponentPropsWithoutRef, ReactNode } from 'react'
import { ContextMenu as RadixContextMenu, DropdownMenu } from 'radix-ui'
import { Check, ChevronRight } from 'lucide-react'
import { cn } from './cn'
import { preventPointerCloseAutoFocus } from './focus'
import { MENU_CLASSES, menuItemClass } from './menu-styles'

function MenuItemBody({
  icon,
  label,
  description,
  danger = false
}: {
  icon?: ReactNode
  label: ReactNode
  description?: ReactNode
  danger?: boolean
}): React.JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      {icon && <span className={danger ? MENU_CLASSES.iconDanger : MENU_CLASSES.icon}>{icon}</span>}
      <span className="min-w-0">
        <span className="block truncate font-normal">{label}</span>
        {description && (
          <span className="mt-0.5 block truncate text-caption text-fg-secondary">
            {description}
          </span>
        )}
      </span>
    </span>
  )
}

export function MenuContent({
  className,
  sideOffset = 6,
  collisionPadding = 8,
  onCloseAutoFocus,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenu.Content>): React.JSX.Element {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          if (!event.defaultPrevented) {
            preventPointerCloseAutoFocus(event)
          }
        }}
        className={cn(MENU_CLASSES.surface, 'min-w-[180px]', className)}
        {...props}
      />
    </DropdownMenu.Portal>
  )
}

interface MenuItemProps {
  icon?: ReactNode
  label: ReactNode
  description?: ReactNode
  selected?: boolean
  muted?: boolean
  danger?: boolean
  disabled?: boolean
  onSelect?: () => void
  className?: string
}

export function MenuItem({
  icon,
  label,
  description,
  selected = false,
  muted = false,
  danger = false,
  disabled = false,
  onSelect,
  className
}: MenuItemProps): React.JSX.Element {
  return (
    <DropdownMenu.Item
      disabled={disabled}
      onSelect={onSelect}
      className={menuItemClass(muted, className, danger)}
    >
      <MenuItemBody icon={icon} label={label} description={description} danger={danger} />
      {selected && <Check className={MENU_CLASSES.check} strokeWidth={1.85} />}
    </DropdownMenu.Item>
  )
}

export function MenuLabel({
  children,
  className
}: {
  children: ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <DropdownMenu.Label className={cn(MENU_CLASSES.label, className)}>
      {children}
    </DropdownMenu.Label>
  )
}

export const MenuSub = DropdownMenu.Sub

interface MenuSubTriggerProps {
  icon?: ReactNode
  label: ReactNode
  description?: ReactNode
  selected?: boolean
  className?: string
}

export function MenuSubTrigger({
  icon,
  label,
  description,
  selected = false,
  className
}: MenuSubTriggerProps): React.JSX.Element {
  return (
    <DropdownMenu.SubTrigger
      className={cn(
        MENU_CLASSES.itemBase,
        MENU_CLASSES.itemDefault,
        MENU_CLASSES.subTriggerOpen,
        className
      )}
    >
      <MenuItemBody icon={icon} label={label} description={description} />
      <span className="flex shrink-0 items-center gap-1.5">
        {selected && <Check className={MENU_CLASSES.check} strokeWidth={1.85} />}
        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
      </span>
    </DropdownMenu.SubTrigger>
  )
}

export function MenuSubContent({
  className,
  sideOffset = 6,
  alignOffset = -6,
  collisionPadding = 8,
  ...props
}: ComponentPropsWithoutRef<typeof DropdownMenu.SubContent>): React.JSX.Element {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.SubContent
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        className={cn(MENU_CLASSES.surface, 'min-w-[148px]', className)}
        {...props}
      />
    </DropdownMenu.Portal>
  )
}

export function MenuSeparator({ className }: { className?: string }): React.JSX.Element {
  return <DropdownMenu.Separator className={cn(MENU_CLASSES.separator, className)} />
}

export const ContextMenu = RadixContextMenu.Root
export const ContextMenuTrigger = RadixContextMenu.Trigger

export function ContextMenuContent({
  className,
  alignOffset = 10,
  collisionPadding = 8,
  onCloseAutoFocus,
  ...props
}: ComponentPropsWithoutRef<typeof RadixContextMenu.Content>): React.JSX.Element {
  return (
    <RadixContextMenu.Portal>
      <RadixContextMenu.Content
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          if (!event.defaultPrevented) {
            preventPointerCloseAutoFocus(event)
          }
        }}
        className={cn(MENU_CLASSES.contextSurface, 'min-w-[180px]', className)}
        {...props}
      />
    </RadixContextMenu.Portal>
  )
}

export function ContextMenuItem({
  icon,
  label,
  description,
  selected = false,
  muted = false,
  danger = false,
  disabled = false,
  onSelect,
  className
}: MenuItemProps): React.JSX.Element {
  return (
    <RadixContextMenu.Item
      disabled={disabled}
      onSelect={onSelect}
      className={menuItemClass(muted, className, danger)}
    >
      <MenuItemBody icon={icon} label={label} description={description} danger={danger} />
      {selected && <Check className={MENU_CLASSES.check} strokeWidth={1.85} />}
    </RadixContextMenu.Item>
  )
}

export function ContextMenuSeparator({ className }: { className?: string }): React.JSX.Element {
  return <RadixContextMenu.Separator className={cn(MENU_CLASSES.separator, className)} />
}
