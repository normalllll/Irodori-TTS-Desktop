import type { ReactNode } from 'react'
import { cn } from './cn'

export interface EmptyStateProps {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  /** Usually the button that creates the first item. */
  action?: ReactNode
  /** `start` begins at the top left, for a text that has a whole page to itself. */
  align?: 'center' | 'start'
  className?: string
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  align = 'center',
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-2',
        align === 'center' ? 'items-center justify-center p-6 text-center' : 'items-start pt-2',
        className,
      )}
    >
      {icon && (
        <span aria-hidden className="text-3xl leading-none text-faint">
          {icon}
        </span>
      )}
      <p className="m-0 text-sm font-bold break-words">{title}</p>
      {description && <p className="m-0 max-w-96 text-xs break-words text-muted">{description}</p>}
      {action && (
        <div className={cn('mt-1.5 flex flex-wrap gap-2', align === 'center' && 'justify-center')}>
          {action}
        </div>
      )}
    </div>
  )
}
