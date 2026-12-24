import { Checkmark12Filled } from '@fluentui/react-icons'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ModelStep } from '@/routes/router'
import { cn } from '@/components/ui/cn'

const STEPS: readonly ModelStep[] = ['recordings', 'preprocess', 'training']

/** The space between a step's number and its label, in pixels (`gap-[7px]`). */
const LABEL_GAP = 7

/** Whether the bar with its labels is wider than the room its row leaves for it. */
function useCompact(language: string) {
  const room = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLElement>(null)
  const [compact, setCompact] = useState(false)
  const [full, setFull] = useState<number>()
  const labelled = useRef(0)
  useLayoutEffect(() => {
    const space = room.current
    const nav = bar.current
    if (!space || !nav) return
    const measure = () => {
      let width = nav.offsetWidth
      let hidden = false
      for (const label of nav.querySelectorAll<HTMLElement>('[data-step-label]')) {
        // A hidden label is 1px wide and out of the flow: its text and gap are added back.
        if (label.offsetWidth <= 1) {
          width += label.scrollWidth + LABEL_GAP
          hidden = true
        }
      }
      // Without labels the steps are also narrower, so that estimate falls short of the
      // labelled width; the room would then shrink and grow in turn.
      if (!hidden || width > labelled.current) labelled.current = width
      setFull(labelled.current)
      setCompact(labelled.current > space.clientWidth)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(space)
    observer.observe(nav)
    return () => observer.disconnect()
    // Another language has other label widths, which a bar without labels does not show.
  }, [language])
  return { room, bar, compact, full }
}

/** Recording, preprocessing and training as one segmented pill: the current step is a raised segment with its number,
 * finished ones carry a green tick. It takes the room left in its row; below 1280px the labels
 * give way to the numbers when that is too little for them. */
export function StepBar({
  current,
  done,
  onSelect,
}: {
  current: ModelStep
  done: Record<ModelStep, boolean>
  onSelect: (step: ModelStep) => void
}) {
  const { t, i18n } = useTranslation()
  const { room, bar, compact, full } = useCompact(i18n.language)
  return (
    <div
      ref={room}
      // The room asks for the width of the labelled bar and gives it up before the run pills do;
      // the labels go when it gets less.
      style={{ flexBasis: full }}
      className="flex min-w-[150px] flex-1 max-xl:shrink-[9999] xl:min-w-max xl:shrink-0 xl:basis-auto"
    >
      <nav
        ref={bar}
        aria-label={t('page_models.steps_label')}
        className="flex shrink-0 items-center gap-1 rounded-pill bg-fill p-1"
      >
        {STEPS.map((step, index) => {
          const active = step === current
          const finished = done[step] && !active
          return (
            <button
              key={step}
              type="button"
              aria-current={active ? 'step' : undefined}
              onClick={() => onSelect(step)}
              className={cn(
                'flex h-[29px] shrink-0 items-center gap-[7px] rounded-pill border-0 text-[13px] font-bold whitespace-nowrap',
                active
                  ? 'bg-raised pr-[13px] pl-[5px] text-accent-text shadow-control'
                  : 'bg-transparent px-[13px] text-fg-2 hover:text-fg',
                compact && 'max-xl:px-[5px]',
              )}
            >
              {finished ? (
                <Checkmark12Filled aria-hidden className="-mr-0.5 shrink-0 text-success-solid" />
              ) : (
                <span
                  aria-hidden
                  className={cn(
                    'flex size-[21px] shrink-0 items-center justify-center rounded-pill font-display text-[11px] font-extrabold',
                    active ? 'bg-accent text-white' : 'bg-border text-muted',
                  )}
                >
                  {index + 1}
                </span>
              )}
              <span data-step-label className={cn(compact && 'max-xl:sr-only')}>
                {t(`page_models.step_${step}`)}
              </span>
            </button>
          )
        })}
      </nav>
    </div>
  )
}
