import type { ComponentProps } from 'react'
import { cn } from '@/components/ui/cn'

/** A card of the right-hand column. */
export function Panel({ className, ...props }: ComponentProps<'section'>) {
  return (
    <section
      className={cn(
        'flex flex-col rounded-panel bg-surface p-4 shadow-panel tight:px-3 tight:py-2.5',
        className,
      )}
      {...props}
    />
  )
}

export const PANEL_TITLE = 'm-0 text-sm font-extrabold'
