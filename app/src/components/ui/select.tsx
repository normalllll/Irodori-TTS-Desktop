import { Select as BaseSelect } from '@base-ui/react/select'
import { Checkmark16Regular, ChevronDown16Regular } from '@fluentui/react-icons'
import type { ReactNode } from 'react'
import { cn } from './cn'
import { LIST_ITEM, POPUP } from './popup'

export interface SelectOption<T extends string> {
  value: T
  label: ReactNode
  /** A second line in the list, which the closed field leaves out. */
  detail?: ReactNode
  disabled?: boolean
}

export interface SelectProps<T extends string> {
  value: T | null
  onValueChange: (value: T) => void
  options: readonly SelectOption<T>[]
  /** The accessible name of the trigger. */
  'aria-label'?: string
  /** A visible name above the trigger. */
  label?: ReactNode
  placeholder?: ReactNode
  disabled?: boolean
  className?: string
}

export function Select<T extends string>({
  value,
  onValueChange,
  options,
  label,
  placeholder,
  disabled,
  className,
  ...props
}: SelectProps<T>) {
  return (
    <BaseSelect.Root<T>
      value={value}
      onValueChange={(next) => next !== null && onValueChange(next)}
      items={options}
      disabled={disabled}
    >
      <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
        {label && (
          <BaseSelect.Label className="text-[13px] font-extrabold">{label}</BaseSelect.Label>
        )}
        <BaseSelect.Trigger
          aria-label={props['aria-label']}
          className="flex h-[38px] w-full min-w-0 items-center gap-2 rounded-control border-0 bg-field pr-2.5 pl-3 text-[13.5px] font-medium text-fg data-disabled:opacity-50"
        >
          <BaseSelect.Value
            placeholder={placeholder}
            className="min-w-0 flex-1 truncate text-left"
          />
          <BaseSelect.Icon className="flex shrink-0 text-muted">
            <ChevronDown16Regular aria-hidden />
          </BaseSelect.Icon>
        </BaseSelect.Trigger>
      </div>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={6} alignItemWithTrigger={false} className="z-50">
          <BaseSelect.Popup className={cn(POPUP, 'min-w-(--anchor-width) p-[5px]')}>
            <BaseSelect.List className="scrollbar-clear-corner max-h-(--available-height) overflow-y-auto">
              {options.map((option) => (
                <BaseSelect.Item
                  key={option.value}
                  value={option.value}
                  disabled={option.disabled}
                  className={LIST_ITEM}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <BaseSelect.ItemText className="min-w-0">{option.label}</BaseSelect.ItemText>
                    {option.detail && (
                      <span className="text-xs font-medium text-muted">{option.detail}</span>
                    )}
                  </span>
                  <BaseSelect.ItemIndicator className="flex shrink-0 text-accent-text">
                    <Checkmark16Regular aria-hidden />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  )
}
