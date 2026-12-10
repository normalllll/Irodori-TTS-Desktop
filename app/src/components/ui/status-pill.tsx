import type { ReactNode } from 'react'
import { cn } from './cn'

const SOFT = {
  neutral: 'bg-fill-strong text-fg-3',
  ok: 'bg-success-bg text-success-fg',
  warn: 'bg-sound-soft text-sound-raw',
  danger: 'bg-danger-bg text-danger-text',
  accent: 'bg-accent-soft text-accent-soft-fg',
}

const TEXT = {
  neutral: 'text-muted',
  ok: 'text-success-fg',
  warn: 'text-sound-raw',
  danger: 'text-danger-text',
  accent: 'text-accent-soft-fg',
}

const DOT = {
  neutral: 'bg-track-strong',
  ok: 'bg-success-solid',
  warn: 'bg-sound-dot',
  danger: 'bg-danger-fg',
  accent: 'bg-accent-deep',
}

export type StatusTone = keyof typeof SOFT

export interface StatusPillProps {
  tone?: StatusTone
  /** A coloured dot and text without a background, as in table rows and lists. */
  dot?: boolean
  children: ReactNode
  className?: string
}

export function StatusPill({ tone = 'neutral', dot, children, className }: StatusPillProps) {
  return (
    <span
      data-tone={tone}
      className={cn(
        'inline-flex shrink-0 items-center font-bold whitespace-nowrap',
        dot
          ? cn('gap-[5px] text-xs leading-[17px]', TEXT[tone])
          : cn('gap-1.5 rounded-pill px-2 py-0.5 text-[11.5px] leading-4', SOFT[tone]),
        className,
      )}
    >
      {dot && <span aria-hidden className={cn('size-[7px] shrink-0 rounded-pill', DOT[tone])} />}
      {children}
    </span>
  )
}
