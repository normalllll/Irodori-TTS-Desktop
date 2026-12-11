import type { ComponentProps } from 'react'
import { cn } from '@/components/ui/cn'

/** A section of the right-hand column, which is one grey block. */
export function Panel({ className, ...props }: ComponentProps<'section'>) {
  return (
    <section
      className={cn('flex flex-col px-4 py-2.5 tight:px-3 tight:py-1.5', className)}
      {...props}
    />
  )
}

export const PANEL_TITLE = 'm-0 text-sm font-extrabold'
