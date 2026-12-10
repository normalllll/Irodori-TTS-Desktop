import { Pause16Filled, Play16Filled } from '@fluentui/react-icons'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/components/ui/cn'
import { Tooltip } from '@/components/ui/tooltip'
import { avatarColour, initial, type Tone } from './state'

export const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-success-fg',
  accent: 'text-accent-soft-fg',
  pink: 'text-tone-fg',
  warn: 'text-sound-raw',
  danger: 'text-danger-text',
  neutral: 'text-muted',
}

export const TONE_DOT: Record<Tone, string> = {
  ok: 'bg-success-solid',
  accent: 'bg-accent-deep',
  pink: 'bg-pink',
  warn: 'bg-sound-dot',
  danger: 'bg-danger-fg',
  neutral: 'bg-track-strong',
}

/** A coloured dot and its text, as in the model list and table rows. */
export function ToneText({
  tone,
  children,
  className,
}: {
  tone: Tone
  children: ReactNode
  className?: string
}) {
  return (
    <span className={cn('flex min-w-0 items-center gap-1.5', TONE_TEXT[tone], className)}>
      <span aria-hidden className={cn('size-[7px] shrink-0 rounded-pill', TONE_DOT[tone])} />
      <span className="min-w-0 truncate">{children}</span>
    </span>
  )
}

export function Avatar({ id, name, muted }: { id: string; name: string; muted?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-pill font-display text-sm font-extrabold',
        muted ? 'bg-border-dashed text-fg' : 'text-white',
      )}
      style={muted ? undefined : { background: avatarColour(id) }}
    >
      {initial(name)}
    </span>
  )
}

/** A white panel of the page; the token's corner radius. */
export const PANEL = 'rounded-panel bg-surface shadow-panel'

/** The bold label of a section inside a panel. It takes the room left in its row, or with
 * `oneLine` its own width, so that what stands beside it gives way instead. */
export function SectionLabel({
  children,
  className,
  oneLine,
}: {
  children: ReactNode
  className?: string
  oneLine?: boolean
}) {
  return (
    <span
      className={cn(
        'text-[13px] font-extrabold',
        oneLine ? 'shrink-0 whitespace-nowrap' : 'min-w-0 flex-1',
        className,
      )}
    >
      {children}
    </span>
  )
}

/** A row's 30px icon button with a tooltip. */
export function IconButton({
  label,
  children,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'aria-label'> & { label: string }) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        className={cn(
          'inline-flex size-[30px] shrink-0 items-center justify-center rounded-control-sm border-0 bg-transparent p-0 text-muted transition-colors enabled:hover:bg-fill-strong enabled:hover:text-fg disabled:opacity-40',
          className,
        )}
        {...props}
      >
        {children}
      </button>
    </Tooltip>
  )
}

/** A round play button. */
export function PlayButton({
  playing,
  onClick,
  label,
  size = 36,
  className,
  disabled,
}: {
  playing: boolean
  onClick: () => void
  label: string
  size?: number
  className?: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={playing}
      disabled={disabled}
      onClick={onClick}
      style={{ width: size, height: size }}
      className={cn(
        'flex shrink-0 items-center justify-center rounded-pill border-0 p-0 text-white disabled:opacity-40',
        className,
      )}
    >
      {playing ? <Pause16Filled aria-hidden /> : <Play16Filled aria-hidden />}
    </button>
  )
}
