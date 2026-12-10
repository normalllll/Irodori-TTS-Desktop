import { Checkmark12Filled } from '@fluentui/react-icons'
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import type { ModelStep } from '@/routes/router'
import { cn } from '@/components/ui/cn'

const STEPS: readonly ModelStep[] = ['recordings', 'preprocess', 'training']

/** 1 录音 › 2 预处理 › 3 训练: the current step is tinted, finished ones carry a tick. */
export function StepBar({
  current,
  done,
  onSelect,
}: {
  current: ModelStep
  done: Record<ModelStep, boolean>
  onSelect: (step: ModelStep) => void
}) {
  const { t } = useTranslation()
  return (
    <nav
      aria-label={t('page_models.steps_label')}
      className="flex shrink-0 items-center rounded-pill bg-surface p-1 shadow-pill"
    >
      {STEPS.map((step, index) => {
        const active = step === current
        const finished = done[step] && !active
        return (
          <Fragment key={step}>
            {index > 0 && (
              <span
                aria-hidden
                className={cn(
                  'h-0.5 w-[18px] shrink-0 max-[1180px]:w-2.5',
                  done[STEPS[index - 1] as ModelStep] ? 'bg-success-solid' : 'bg-border-dashed',
                )}
              />
            )}
            <button
              type="button"
              aria-current={active ? 'step' : undefined}
              onClick={() => onSelect(step)}
              className={cn(
                'flex h-8 shrink-0 items-center gap-2 rounded-pill border-0 pr-3.5 pl-1.5 text-[13px] font-bold whitespace-nowrap',
                active ? 'bg-accent-soft text-accent-soft-fg' : 'bg-transparent text-fg-2',
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'flex size-[22px] items-center justify-center rounded-pill font-display text-[11px] font-extrabold',
                  active && 'bg-accent text-white',
                  finished && 'bg-success-bg text-success-fg',
                  !active && !finished && 'bg-fill-strong',
                )}
              >
                {finished ? <Checkmark12Filled /> : index + 1}
              </span>
              <span className="@max-[1000px]/header:sr-only">{t(`page_models.step_${step}`)}</span>
            </button>
          </Fragment>
        )
      })}
    </nav>
  )
}
