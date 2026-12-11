import { Slider } from '@base-ui/react/slider'
import { ArrowCounterclockwise16Regular } from '@fluentui/react-icons'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from './cn'

export interface SliderFieldProps {
  label: string
  value: number
  /** Called while the slider moves and when a typed value is accepted. */
  onValueChange: (value: number) => void
  /** Called when a change is finished: the slider is let go, or a value is accepted. */
  onValueCommitted?: (value: number) => void
  min: number
  max: number
  step: number
  /** Offers a reset button while the value differs from it. */
  defaultValue?: number
  /** A tooltip on the label. */
  hint?: string
  disabled?: boolean
  className?: string
  labelClassName?: string
}

function decimalsOf(step: number): number {
  const [, fraction = ''] = String(step).split('.')
  return fraction.length
}

export function SliderField({
  label,
  value,
  onValueChange,
  onValueCommitted,
  min,
  max,
  step,
  defaultValue,
  hint,
  disabled,
  className,
  labelClassName,
}: SliderFieldProps) {
  const { t } = useTranslation()
  // The text while it is being typed; `null` shows the value.
  const [draft, setDraft] = useState<string | null>(null)
  const decimals = decimalsOf(step)
  const text = value.toFixed(decimals)

  const accept = (next: number) => {
    if (next !== value) onValueChange(next)
    onValueCommitted?.(next)
  }

  const commit = () => {
    if (draft === null) return
    setDraft(null)
    const typed = Number(draft.trim())
    if (draft.trim() === '' || !Number.isFinite(typed)) return
    const next = Number(Math.min(max, Math.max(min, typed)).toFixed(decimals))
    if (next !== value) accept(next)
  }

  return (
    <div className={cn('flex min-w-0 items-center gap-2.5', className)}>
      <span
        className={cn(
          'w-[58px] shrink-0 truncate text-[12.5px] font-bold text-fg-2',
          labelClassName,
        )}
        title={hint ?? label}
      >
        {label}
      </span>
      <Slider.Root
        value={value}
        onValueChange={(next) => onValueChange(next as number)}
        onValueCommitted={(next) => onValueCommitted?.(next as number)}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        className="min-w-0 flex-1 data-disabled:opacity-50"
      >
        <Slider.Control className="flex h-6 cursor-pointer touch-none items-center">
          <Slider.Track className="h-1 w-full rounded-pill bg-track">
            <Slider.Indicator className="rounded-pill bg-accent" />
            {/* A 14px knob; its ::after takes the pointer over 24px. */}
            <Slider.Thumb
              getAriaLabel={() => label}
              className="size-3.5 rounded-pill border-[1.5px] border-accent bg-white shadow-knob after:absolute after:-inset-[5px] after:rounded-pill after:content-[''] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
            />
          </Slider.Track>
        </Slider.Control>
      </Slider.Root>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={draft ?? text}
        disabled={disabled}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
          else if (event.key === 'Escape') setDraft(null)
        }}
        className="h-[30px] w-11 shrink-0 rounded-[8px] border-0 bg-field text-center text-[12.5px] font-bold text-fg disabled:opacity-50"
      />
      {defaultValue !== undefined && (
        // The slot keeps its width, so the slider does not move when the button appears.
        <span className="flex w-6 shrink-0 justify-center">
          {text !== defaultValue.toFixed(decimals) && (
            <button
              type="button"
              aria-label={t('ui.reset_name', { name: label })}
              title={t('ui.reset')}
              disabled={disabled}
              onClick={() => {
                setDraft(null)
                accept(defaultValue)
              }}
              className="flex size-6 items-center justify-center rounded-tag border-0 bg-transparent p-0 text-muted hover:text-fg disabled:opacity-50"
            >
              <ArrowCounterclockwise16Regular aria-hidden />
            </button>
          )}
        </span>
      )}
    </div>
  )
}
