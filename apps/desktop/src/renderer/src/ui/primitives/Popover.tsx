import type { ComponentPropsWithoutRef } from 'react'
import { Popover as RadixPopover } from 'radix-ui'
import { cn } from '../cn'
import { preventPointerCloseAutoFocus } from '../focus'
import { MENU_CLASSES } from '../menu-styles'

export const Popover = RadixPopover.Root
export const PopoverAnchor = RadixPopover.Anchor
export const PopoverTrigger = RadixPopover.Trigger

/**
 * 浮层内容：复用菜单表面与 `.tewio-menu` 弹出动画。
 * 用于可搜索下拉等需要自定义内容的场景。
 */
export function PopoverContent({
  className,
  sideOffset = 6,
  collisionPadding = 8,
  onCloseAutoFocus,
  ...props
}: ComponentPropsWithoutRef<typeof RadixPopover.Content>): React.JSX.Element {
  return (
    <RadixPopover.Portal>
      <RadixPopover.Content
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          if (!event.defaultPrevented) {
            preventPointerCloseAutoFocus(event)
          }
        }}
        className={cn(MENU_CLASSES.surface, className)}
        {...props}
      />
    </RadixPopover.Portal>
  )
}
