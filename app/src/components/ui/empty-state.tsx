import type { ReactNode } from 'react'
import { cn } from './cn'

export interface EmptyStateProps {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  /** Usually the button that creates the first item. */
  action?: ReactNode
  className?: string
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col items-center justify-center gap-2 p-6 text-center',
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
      {action && <div className="mt-1.5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  )
}
