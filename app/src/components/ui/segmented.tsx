import { Radio } from '@base-ui/react/radio'
import { RadioGroup } from '@base-ui/react/radio-group'
import type { ReactNode } from 'react'
import { cn } from './cn'

export interface SegmentedProps<T extends string> {
  value: T
  onValueChange: (value: T) => void
  /** Two to four choices, shown with equal widths. */
  options: readonly { value: T; label: ReactNode; disabled?: boolean }[]
  'aria-label': string
  /** `md` fills a panel; `sm` and `xs` sit in a toolbar or a status line. */
  size?: 'xs' | 'sm' | 'md'
  disabled?: boolean
  className?: string
}

const SIZES = {
  xs: {
    inset: 4,
    track: 'rounded-[7px] p-0.5',
    knob: 'inset-y-0.5 left-0.5 rounded-[5px] bg-raised',
    item: 'h-[22px] px-2 text-[11px] text-fg',
  },
  sm: {
    inset: 6,
    track: 'rounded-control p-[3px]',
    knob: 'inset-y-[3px] left-[3px] rounded-[8px] bg-raised',
    item: 'h-[26px] px-3 text-xs text-muted',
  },
  md: {
    inset: 8,
    track: 'rounded-card p-1',
    knob: 'inset-y-1 left-1 rounded-control-sm bg-surface',
    item: 'h-8 px-3 text-[13px] text-muted',
  },
}

export function Segmented<T extends string>({
  value,
  onValueChange,
  options,
  size = 'md',
  disabled,
  className,
  ...props
}: SegmentedProps<T>) {
  const selected = options.findIndex((option) => option.value === value)
  const { inset } = SIZES[size]
  return (
    <RadioGroup
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      aria-label={props['aria-label']}
      disabled={disabled}
      className={cn(
        'relative grid auto-cols-fr grid-flow-col bg-fill-strong',
        SIZES[size].track,
        className,
      )}
    >
      {selected >= 0 && (
        <span
          aria-hidden
          className={cn(
            'absolute shadow-knob transition-transform duration-300 ease-[cubic-bezier(.3,1.3,.5,1)]',
            SIZES[size].knob,
          )}
          style={{
            width: `calc((100% - ${inset}px) / ${options.length})`,
            transform: `translateX(${selected * 100}%)`,
          }}
        />
      )}
      {options.map((option) => (
        <Radio.Root
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          nativeButton
          render={<button type="button" />}
          className={cn(
            'relative min-w-0 cursor-pointer truncate border-0 bg-transparent font-bold transition-colors duration-200',
            'data-checked:text-fg data-disabled:cursor-default data-disabled:opacity-50',
            SIZES[size].item,
          )}
        >
          {option.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  )
}
