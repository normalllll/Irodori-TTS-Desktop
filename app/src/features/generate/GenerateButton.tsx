import { Play20Filled } from '@fluentui/react-icons'
import { useTranslation } from 'react-i18next'
import { cn } from '@/components/ui/cn'
import type { Generation } from './useGeneration'

const RADIUS = 15
const LENGTH = 2 * Math.PI * RADIUS

function Ring({ step, total }: { step?: number; total?: number }) {
  const share = total ? Math.min(1, (step ?? 0) / total) : null
  return (
    <svg
      aria-hidden
      viewBox="0 0 38 38"
      className={cn('absolute inset-0', share === null && 'animate-spin')}
    >
      <circle
        cx="19"
        cy="19"
        r={RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeDasharray={`${(share ?? 0.25) * LENGTH} ${LENGTH}`}
        transform="rotate(-90 19 19)"
      />
    </svg>
  )
}

/** Starts a generation, shows its steps while it runs and stops it. */
export function GenerateButton({
  generation,
  disabled,
  compact,
  onGenerate,
}: {
  generation: Generation
  disabled: boolean
  /** The smaller button of a short window. */
  compact?: boolean
  onGenerate: () => void
}) {
  const { t } = useTranslation()
  const { running, stoppable, stopping, step, total } = generation

  let label = t('tag_editor.generate')
  if (running) label = t(stopping ? 'page_generate.stopping' : 'page_generate.generating')

  return (
    <button
      type="button"
      disabled={running ? !stoppable : disabled}
      aria-label={running && stoppable ? t('page_generate.generating_stop') : undefined}
      title={running && stoppable ? t('page_generate.stop') : undefined}
      onClick={() => (running ? void generation.stop() : onGenerate())}
      className={cn(
        'flex shrink-0 items-center gap-3 rounded-pill border-0 bg-accent pr-[26px] text-[17px] font-extrabold whitespace-nowrap text-white',
        'shadow-[0_6px_16px_rgba(39,183,237,0.35)] enabled:hover:brightness-95 disabled:opacity-50 disabled:shadow-none',
        compact ? 'h-11 pl-1' : 'h-[52px] pl-2',
      )}
    >
      <span className="relative flex size-[38px] items-center justify-center rounded-full bg-white/25">
        {running ? (
          <>
            <Ring step={step} total={total} />
            <span className="font-display text-[11px] font-extrabold">{total ? step : ''}</span>
          </>
        ) : (
          <Play20Filled aria-hidden />
        )}
      </span>
      {label}
    </button>
  )
}
