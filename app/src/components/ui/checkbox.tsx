import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import type { ReactNode } from 'react'
import { cn } from './cn'

export type CheckboxProps = Omit<BaseCheckbox.Root.Props, 'className' | 'children'> & {
  /** Visible text beside the box; without it, pass `aria-label`. */
  label?: ReactNode
  className?: string
}

export function Checkbox({ label, className, ...props }: CheckboxProps) {
  const control = (
    <BaseCheckbox.Root
      className="flex size-[17px] shrink-0 cursor-pointer items-center justify-center rounded-[3px] border-[1.5px] border-solid border-track-strong bg-surface p-0 text-white transition-colors data-checked:border-accent-deep data-checked:bg-accent-deep data-disabled:cursor-default data-disabled:opacity-50 data-indeterminate:border-accent-deep data-indeterminate:bg-accent-deep"
      {...props}
    >
      <BaseCheckbox.Indicator className="flex data-unchecked:hidden">
        <svg aria-hidden viewBox="0 0 17 17" fill="none" className="size-[17px]">
          <path
            d={props.indeterminate ? 'M4 8.5h9' : 'M3.5 8.8l3.3 3.2 6.7-7.2'}
            stroke="currentColor"
            strokeWidth="2.6"
          />
        </svg>
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  )
  if (!label) return <span className={cn('inline-flex', className)}>{control}</span>
  return (
    <label className={cn('flex min-w-0 items-center gap-2.5 text-[13px] font-bold', className)}>
      {control}
      <span className="min-w-0">{label}</span>
    </label>
  )
}
