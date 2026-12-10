import { Progress as BaseProgress } from '@base-ui/react/progress'
import { cn } from './cn'

export interface ProgressProps {
  /** Percent from 0 to 100, or null while the total is unknown. */
  value: number | null
  label: string
  className?: string
}

export function Progress({ value, label, className }: ProgressProps) {
  return (
    <BaseProgress.Root value={value} aria-label={label} className={cn('min-w-0', className)}>
      <BaseProgress.Track className="h-1.5 overflow-hidden rounded-pill bg-border">
        <BaseProgress.Indicator className="block h-full rounded-pill bg-accent transition-[width] duration-300 data-indeterminate:w-1/3 data-indeterminate:animate-pulse" />
      </BaseProgress.Track>
    </BaseProgress.Root>
  )
}
