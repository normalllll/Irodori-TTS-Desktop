import { Switch as BaseSwitch } from '@base-ui/react/switch'
import type { ReactNode } from 'react'
import { cn } from './cn'

export type SwitchProps = Omit<BaseSwitch.Root.Props, 'className' | 'children'> & {
  /** Visible text beside the control; without it, pass `aria-label`. */
  label?: ReactNode
  className?: string
}

export function Switch({ label, className, ...props }: SwitchProps) {
  const control = (
    <BaseSwitch.Root
      className="relative h-5 w-9 shrink-0 cursor-pointer rounded-pill border-0 bg-track-strong p-0 transition-colors data-checked:bg-accent data-disabled:cursor-default data-disabled:opacity-50"
      {...props}
    >
      <BaseSwitch.Thumb className="absolute top-0.5 left-0.5 size-4 rounded-pill bg-white shadow-knob transition-transform duration-200 data-checked:translate-x-4" />
    </BaseSwitch.Root>
  )
  if (!label) return <span className={cn('inline-flex', className)}>{control}</span>
  return (
    <label className={cn('flex min-w-0 items-center gap-2 text-[13px] font-bold', className)}>
      {control}
      <span className="min-w-0">{label}</span>
    </label>
  )
}
