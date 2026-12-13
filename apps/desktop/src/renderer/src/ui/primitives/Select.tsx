import type { ReactNode } from 'react'
import { Select as RadixSelect } from 'radix-ui'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '../cn'
import { preventPointerCloseAutoFocus } from '../focus'
import { MENU_CLASSES } from '../menu-styles'

export interface SelectOption<V extends string> {
  value: V
  label: ReactNode
  /** 右侧辅助说明（如协议标识），以等宽小字展示。 */
  hint?: ReactNode
  disabled?: boolean
}

export interface SelectProps<V extends string> {
  value: V
  options: readonly SelectOption<V>[]
  onChange: (next: V) => void
  placeholder?: ReactNode
  disabled?: boolean
  className?: string
  'aria-label'?: string
}

/**
 * 单选下拉。弹出层复用 `.tewio-menu` 动画（以触发点为原点缩放 + 淡入），
 * 焦点、键盘、点击外部关闭全部交给 Radix。
 */
export function Select<V extends string>({
  value,
  options,
  onChange,
  placeholder,
  disabled,
  className,
  'aria-label': ariaLabel
}: SelectProps<V>): React.JSX.Element {
  return (
    <RadixSelect.Root value={value} onValueChange={(v) => onChange(v as V)} disabled={disabled}>
      <RadixSelect.Trigger
        aria-label={ariaLabel}
        className={cn(
          'group flex h-[34px] w-full cursor-pointer items-center justify-between gap-2 rounded-control border border-card bg-surface px-3 text-left text-ui text-fg transition-colors',
          'hover:border-accent/25 data-[state=open]:border-accent/45 data-[state=open]:ring-2 data-[state=open]:ring-accent/8',
          'disabled:cursor-not-allowed disabled:opacity-50',
          className
        )}
      >
        <span className="truncate">
          <RadixSelect.Value placeholder={placeholder} />
        </span>
        <RadixSelect.Icon asChild>
          <ChevronDown
            className="tewio-chevron h-4 w-4 shrink-0 text-fg-muted group-data-[state=open]:rotate-180"
            strokeWidth={1.75}
          />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>

      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={6}
          collisionPadding={8}
          onCloseAutoFocus={preventPointerCloseAutoFocus}
          className={cn(
            MENU_CLASSES.surface,
            'w-[var(--radix-select-trigger-width)] max-h-[min(280px,var(--radix-select-content-available-height))]'
          )}
        >
          <RadixSelect.Viewport>
            {options.map((opt) => (
              <RadixSelect.Item
                key={opt.value}
                value={opt.value}
                disabled={opt.disabled}
                className={cn(
                  MENU_CLASSES.itemBase,
                  MENU_CLASSES.itemDefault,
                  'data-[state=checked]:font-medium data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50'
                )}
              >
                <span className="flex min-w-0 items-baseline gap-2">
                  <RadixSelect.ItemText>{opt.label}</RadixSelect.ItemText>
                  {opt.hint && (
                    <span className="truncate font-mono text-caption text-fg-muted">
                      {opt.hint}
                    </span>
                  )}
                </span>
                <RadixSelect.ItemIndicator>
                  <Check className={MENU_CLASSES.check} strokeWidth={1.85} />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  )
}
