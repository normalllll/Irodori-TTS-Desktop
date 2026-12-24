import type { ComponentProps } from 'react'
import { cn } from '@/components/ui/cn'
import type { ChipCategory } from './tags'

const STYLES: Record<ChipCategory, string> = {
  tone: 'bg-tone-bg text-tone-fg',
  sound: 'bg-sound-bg text-sound-fg',
  pause: 'bg-fill-strong text-fg-3',
  raw: 'bg-surface text-fg-2 font-mono font-medium shadow-[inset_0_0_0_1.5px_var(--faint)]',
}

const DOTS: Partial<Record<ChipCategory, string>> = {
  tone: 'rounded-[4px] bg-pink-strong',
  sound: 'rounded-[2px] bg-sound-dot',
}

/** A tag chip outside the editor, styled like the ones in it. */
export function Chip({
  category,
  className,
  children,
  ...props
}: ComponentProps<'span'> & { category: ChipCategory }) {
  const dot = DOTS[category]
  return (
    <span
      className={cn(
        'inline-flex h-[26px] min-w-0 shrink-0 items-center gap-1.5 rounded-tag px-[9px] text-[12.5px] leading-none font-bold whitespace-nowrap',
        STYLES[category],
        className,
      )}
      {...props}
    >
      {dot && <i className={cn('block size-[7px] shrink-0', dot)} />}
      {/* The line height leaves room for descenders, which `truncate` would cut off. */}
      <span className="truncate leading-[1.4]">{children}</span>
    </span>
  )
}
