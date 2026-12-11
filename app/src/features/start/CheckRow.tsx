import {
  ArrowDownload16Filled,
  Checkmark12Filled,
  Dismiss12Filled,
  Warning12Filled,
} from '@fluentui/react-icons'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Progress } from '@/components/ui/progress'

export type CheckState = 'done' | 'warn' | 'failed' | 'active' | 'pending'

const MARK: Record<CheckState, { className: string; icon: ReactNode }> = {
  done: { className: 'bg-success-solid', icon: <Checkmark12Filled /> },
  warn: { className: 'bg-sound-dot', icon: <Warning12Filled /> },
  failed: { className: 'bg-danger-fg', icon: <Dismiss12Filled /> },
  active: { className: 'bg-accent', icon: <ArrowDownload16Filled /> },
  pending: { className: 'border-2 border-solid border-track-strong', icon: null },
}

export interface CheckRowProps {
  state: CheckState
  title: string
  /** A short value beside the title. */
  value?: string
  detail?: ReactNode
  /** Why it failed, on a line of its own. */
  problem?: string
  progress?: { percent: number | null; text: string }
  action?: CheckAction
  /** Another way to the same end, before the action. */
  secondary?: CheckAction
  /** A line under the description, below the actions, which stay level with the rest. */
  below?: ReactNode
}

export interface CheckAction {
  label: string
  onClick: () => void
  disabled?: boolean
  hint?: string
}

function ActionButton({ action, title }: { action: CheckAction; title: string }) {
  return (
    <Button
      size="sm"
      disabled={action.disabled}
      title={action.hint}
      aria-label={`${action.label} ${title}`}
      onClick={action.onClick}
    >
      {action.label}
    </Button>
  )
}

export function CheckRow({
  state,
  title,
  value,
  detail,
  problem,
  progress,
  action,
  secondary,
  below,
}: CheckRowProps) {
  const { t } = useTranslation()
  const mark = MARK[state]
  return (
    <li data-state={state} className="flex flex-col gap-1.5 py-2.5">
      <div className="flex items-center gap-3">
        <span
          role="img"
          aria-label={t(`page_start.state_${state}`)}
          className={cn(
            'flex size-5 shrink-0 items-center justify-center self-start rounded-pill text-[12px] text-white',
            mark.className,
          )}
        >
          {mark.icon}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
            <span className="min-w-0 text-[13.5px] leading-5 font-bold break-words">{title}</span>
            {value && <span className="text-xs break-words text-muted">{value}</span>}
          </div>
          {detail && <div className="text-xs leading-relaxed break-words text-muted">{detail}</div>}
          {problem && (
            <div className="text-xs leading-relaxed font-bold break-words text-danger-text select-text">
              {problem}
            </div>
          )}
          {progress && (
            <div className="mt-0.5 flex flex-col gap-1">
              <Progress value={progress.percent} label={title} />
              {progress.text && <span className="text-xs text-muted">{progress.text}</span>}
            </div>
          )}
        </div>
        {secondary && <ActionButton action={secondary} title={title} />}
        {action && <ActionButton action={action} title={title} />}
      </div>
      {/* Under the description: past the mark and its gap. */}
      {below && <div className="pl-8 text-xs text-muted">{below}</div>}
    </li>
  )
}
