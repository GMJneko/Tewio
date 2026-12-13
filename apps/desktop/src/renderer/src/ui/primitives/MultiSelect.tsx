import type { ReactNode } from 'react'
import { DropdownMenu } from 'radix-ui'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '../cn'
import { preventPointerCloseAutoFocus } from '../focus'
import { MENU_CLASSES } from '../menu-styles'

export interface MultiSelectOption<V extends string> {
  value: V
  label: ReactNode
  hint?: ReactNode
  /** 必选项：始终勾选且不可取消。 */
  disabled?: boolean
}

export interface MultiSelectProps<V extends string> {
  selected: readonly V[]
  options: readonly MultiSelectOption<V>[]
  onToggle: (value: V) => void
  /** 触发器内显示的摘要文本。 */
  summary: ReactNode
  /** 底部快捷操作区（全选 / 清空 / 完成等）。 */
  footer?: ReactNode
  className?: string
  'aria-label'?: string
}

/**
 * 多选下拉：勾选不收起面板。弹出层复用 `.tewio-menu` 动画，焦点与关闭交给 Radix。
 */
export function MultiSelect<V extends string>({
  selected,
  options,
  onToggle,
  summary,
  footer,
  className,
  'aria-label': ariaLabel
}: MultiSelectProps<V>): React.JSX.Element {
  const selectedSet = new Set<string>(selected)
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={ariaLabel}
        className={cn(
          'group flex h-[34px] w-full cursor-pointer items-center justify-between gap-2 rounded-control border border-card bg-surface px-3 text-left text-ui text-fg transition-colors',
          'hover:border-accent/25 data-[state=open]:border-accent/45 data-[state=open]:ring-2 data-[state=open]:ring-accent/8',
          className
        )}
      >
        <span className="truncate">{summary}</span>
        <ChevronDown
          className="tewio-chevron h-4 w-4 shrink-0 text-fg-muted group-data-[state=open]:rotate-180"
          strokeWidth={1.75}
        />
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          sideOffset={6}
          collisionPadding={8}
          onCloseAutoFocus={preventPointerCloseAutoFocus}
          className={cn(MENU_CLASSES.surface, 'w-[var(--radix-dropdown-menu-trigger-width)]')}
        >
          <div className="max-h-[248px] overflow-y-auto">
            {options.map((opt) => (
              <DropdownMenu.CheckboxItem
                key={opt.value}
                checked={selectedSet.has(opt.value)}
                disabled={opt.disabled}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={() => onToggle(opt.value)}
                className={cn(
                  MENU_CLASSES.itemBase,
                  MENU_CLASSES.itemDefault,
                  'data-[state=checked]:font-medium data-[disabled]:cursor-default data-[disabled]:opacity-80'
                )}
              >
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="truncate">{opt.label}</span>
                  {opt.hint && (
                    <span className="truncate font-mono text-caption text-fg-muted">
                      {opt.hint}
                    </span>
                  )}
                </span>
                <DropdownMenu.ItemIndicator>
                  <Check className={MENU_CLASSES.check} strokeWidth={1.85} />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.CheckboxItem>
            ))}
          </div>
          {footer && (
            <div className="concentric-inset-1.5 -mx-1.5 -mb-1.5 mt-1 flex items-center justify-between gap-2 border-t border-hairline px-2.5 py-1.5">
              {footer}
            </div>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** footer 中“完成”按钮：关闭面板。 */
export function MultiSelectDone({
  children = '完成'
}: {
  children?: ReactNode
}): React.JSX.Element {
  return (
    <DropdownMenu.Item className="cursor-pointer rounded-nested bg-subtle px-2.5 py-1 text-caption font-medium text-fg outline-none transition-colors data-[highlighted]:bg-hover">
      {children}
    </DropdownMenu.Item>
  )
}
