import {
  ArrowRight16Regular,
  Checkmark12Filled,
  Dismiss12Regular,
  Edit16Regular,
  SubtractCircle16Regular,
} from '@fluentui/react-icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import { isMessage, showApiError, translateMessage, type Message } from '@/api/messages'
import {
  editRecording,
  materialIssuesQuery,
  projectKeys,
  type Project,
  type TaskView,
} from '@/api/projects'
import { useTaskEvents } from '@/api/taskEvents'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Progress } from '@/components/ui/progress'
import { useStartPreprocess, useTaskList } from './data'
import { LogDialog } from './LogDialog'
import {
  PREPROCESS_PHASES,
  preprocessHead,
  preprocessSteps,
  reducePreprocess,
  splitDuration,
  type PreprocessHead,
  type PreprocessProgress,
  type StepState,
} from './state'
import { IconButton, SectionLabel, WELL } from './ui'

export interface PreprocessStepProps {
  project: Project
  /** This project's preprocessing while it runs. */
  task: TaskView | undefined
  busy: boolean
  /** Compute work runs elsewhere; preprocessing starts once it has ended. */
  waiting: boolean
  onOpenRecording: (id: string | null) => void
  onTrain: () => void
}

function progressOf(task: TaskView | undefined): PreprocessProgress {
  if (!task) return {}
  const phase = task.phase
  return {
    phase: PREPROCESS_PHASES.includes(phase as never)
      ? (phase as PreprocessProgress['phase'])
      : undefined,
    step: task.step,
    total: task.total,
    item: typeof task.item === 'string' ? task.item : undefined,
  }
}

export function PreprocessStep({
  project,
  task,
  busy,
  waiting,
  onOpenRecording,
  onTrain,
}: PreprocessStepProps) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const running = task?.kind === 'initialize'
  const { data: issues = [] } = useQuery({ ...materialIssuesQuery(project.id), enabled: !running })
  const { data: tasks } = useTaskList()
  const [progress, setProgress] = useState<PreprocessProgress>(() =>
    progressOf(running ? task : undefined),
  )
  const [stage, setStage] = useState<Message | null>(null)
  const [log, setLog] = useState<string | null>(null)
  const taskId = running ? task.id : null

  // A new task starts from its own view; later events update it.
  const [followed, setFollowed] = useState(taskId)
  if (followed !== taskId) {
    setFollowed(taskId)
    setProgress(progressOf(running ? task : undefined))
    setStage(null)
  }

  useTaskEvents(
    (event) => {
      if (event.task_id !== taskId) return
      setProgress((value) => reducePreprocess(value, event))
      if (event.event === 'stage' && isMessage(event.message)) setStage(event.message)
    },
    [taskId],
  )

  const startPreprocess = useStartPreprocess(project.id)
  const [starting, setStarting] = useState(false)
  const start = async () => {
    if (starting) return
    setStarting(true)
    try {
      await startPreprocess()
    } finally {
      setStarting(false)
    }
  }

  const refresh = () => {
    void client.invalidateQueries({ queryKey: projectKeys.all })
  }

  const head: PreprocessHead = preprocessHead(project, running, issues)
  const attempt = project.last_attempt
  const steps: StepState[] =
    head === 'running'
      ? preprocessSteps(progress.phase, 'running')
      : head === 'done'
        ? preprocessSteps(null, 'completed')
        : head === 'failed' || head === 'stopped'
          ? preprocessSteps((attempt?.phase as PreprocessProgress['phase']) ?? null, head)
          : preprocessSteps(null, 'idle')

  const included = project.materials.filter((item) => item.included)
  const duration = splitDuration(included.reduce((sum, item) => sum + (item.duration ?? 0), 0))
  const failedItem = attempt?.item
    ? project.materials.find((item) => item.id === attempt.item)
    : undefined
  const lastTask = tasks?.find(
    (entry) =>
      entry.kind === 'initialize' && entry.project?.toLowerCase() === project.root.toLowerCase(),
  )

  const stop = async () => {
    if (!task) return
    try {
      await api.cancelTask(task.id)
    } catch (error) {
      showApiError(t, t('page_models.stop_failed'), error)
    }
  }

  const exclude = async (ids: string[]) => {
    try {
      for (const id of ids)
        await editRecording(project.id, id, { included: false, reviewed: false })
    } catch (error) {
      showApiError(t, t('page_models.save_failed'), error)
    }
    refresh()
  }

  const titles: Record<PreprocessHead, string> = {
    running: t('page_models.pre_running'),
    done: t('page_models.pre_done'),
    failed: t('page_models.pre_failed'),
    stopped: t('page_models.pre_stopped'),
    problems: t('page_models.pre_problems', { count: issues.length }),
    nothing: t('page_models.pre_nothing'),
    changed: t('page_models.pre_changed'),
    pending: t('page_models.pre_pending'),
  }

  let subtitle: string | null = null
  if (head === 'running') {
    subtitle =
      progress.phase === 'encode' && progress.total
        ? t('page_models.pre_encoding', {
            step: progress.step ?? 0,
            total: progress.total,
            file: progress.item ?? '',
          })
        : stage
          ? translateMessage(t, stage)
          : t('page_models.pre_starting')
  } else if (head === 'done' && project.initialization) {
    const created = project.initialization.created
    subtitle = t('page_models.pre_done_detail', {
      count: project.initialization.count ?? included.length,
      date: created ? new Date(created).toLocaleString(i18n.language) : '',
    })
  } else if (head !== 'failed') {
    subtitle = t(`page_models.pre_${head}_detail`)
  }

  const reason =
    attempt?.error && isMessage(attempt.error) ? translateMessage(t, attempt.error) : null
  const tone = {
    running: 'accent',
    done: 'ok',
    failed: 'danger',
    stopped: 'warn',
    problems: 'warn',
    nothing: 'neutral',
    changed: 'warn',
    pending: 'neutral',
  }[head]

  return (
    <div className="flex min-h-0 flex-1 gap-[18px]">
      <section
        aria-label={t('page_models.step_preprocess')}
        className="flex min-w-0 flex-1 flex-col gap-4 overflow-hidden pt-2 pl-1"
      >
        <div className="flex shrink-0 items-start gap-3">
          <span
            aria-hidden
            className={cn(
              'mt-1 size-3 shrink-0 rounded-pill',
              tone === 'accent' && 'bg-accent',
              tone === 'ok' && 'bg-success-solid',
              tone === 'danger' && 'bg-danger-fg',
              tone === 'warn' && 'bg-sound-dot',
              tone === 'neutral' && 'bg-track-strong',
            )}
          />
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className="m-0 text-lg font-extrabold break-words">{titles[head]}</h3>
            {subtitle && <p className="m-0 text-[13px] break-words text-fg-4">{subtitle}</p>}
          </div>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
          <ol
            className="m-0 flex list-none flex-col gap-1 p-0"
            aria-label={t('page_models.pre_steps')}
          >
            {PREPROCESS_PHASES.map((phase, index) => (
              <li
                key={phase}
                className="flex items-start gap-3 rounded-[10px] px-2 py-2.5"
                data-state={steps[index]}
              >
                <StepMark state={steps[index] as StepState} index={index} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span
                    className={cn('text-sm font-bold', steps[index] === 'pending' && 'text-fg-4')}
                  >
                    {t(`page_models.phase_${phase}`)}
                  </span>
                  <span className="text-xs break-words text-muted">
                    {t(`page_models.phase_${phase}_hint`)}
                  </span>
                  {phase === 'encode' && steps[index] === 'active' && progress.total ? (
                    <div className="flex items-center gap-2.5 pt-1">
                      <Progress
                        className="flex-1"
                        value={((progress.step ?? 0) / progress.total) * 100}
                        label={t('page_models.phase_encode')}
                      />
                      <span className="text-xs font-semibold text-fg-2 tabular-nums">
                        {progress.step ?? 0} / {progress.total}
                      </span>
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>

          {head === 'failed' && (
            <div role="alert" className="flex flex-col gap-2.5 rounded-[11px] bg-danger-bg p-3.5">
              <p className="m-0 text-[13px] font-bold break-words text-danger-text select-text">
                {reason ?? t('page_models.pre_failed_unknown')}
              </p>
              <div className="flex flex-wrap gap-2">
                {failedItem && (
                  <Button
                    size="sm"
                    className="bg-surface"
                    onClick={() => onOpenRecording(failedItem.id)}
                  >
                    {t('page_models.open_recording')}
                  </Button>
                )}
                {failedItem?.included && (
                  <Button
                    size="sm"
                    className="bg-surface"
                    disabled={busy}
                    onClick={() => void exclude([failedItem.id])}
                  >
                    {t('page_models.exclude_recording')}
                  </Button>
                )}
                {lastTask && (
                  <Button size="sm" className="bg-surface" onClick={() => setLog(lastTask.id)}>
                    {t('page_models.view_log')}
                  </Button>
                )}
                {reason && (
                  <Button
                    size="sm"
                    className="bg-surface"
                    onClick={() => void navigator.clipboard?.writeText(reason)}
                  >
                    {t('page_models.copy_reason')}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 pt-1">
          {head === 'running' ? (
            <Button size="pill" onClick={() => void stop()}>
              {t('page_models.stop_preprocess')}
            </Button>
          ) : head === 'done' ? (
            // With current data there is nothing to preprocess; the project's menu can still redo it.
            <Button variant="primary" size="pill" onClick={onTrain}>
              {t('page_models.go_train')}
              <ArrowRight16Regular aria-hidden />
            </Button>
          ) : (
            <Button
              variant="primary"
              size="pill"
              disabled={issues.length > 0 || included.length === 0 || waiting || starting}
              onClick={() => void start()}
            >
              {head === 'failed' || head === 'stopped' || head === 'changed'
                ? t('page_models.preprocess_again')
                : t('page_models.start_preprocess')}
            </Button>
          )}
        </div>
        {waiting && head !== 'running' && head !== 'done' && (
          <p className="m-0 text-right text-xs text-muted">{t('page_models.wait_for_task')}</p>
        )}
      </section>

      <section
        aria-label={t('page_models.issues_label')}
        className={cn(
          WELL,
          'flex w-[clamp(300px,34.6%,400px)] shrink-0 flex-col gap-3 overflow-hidden px-[18px] py-4',
        )}
      >
        <div className="flex items-center gap-2">
          <SectionLabel>{t('page_models.issues_label')}</SectionLabel>
          {issues.some((issue) => issue.material_id) && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void exclude(
                  issues.flatMap((issue) => (issue.material_id ? [issue.material_id] : [])),
                )
              }
              className="border-0 bg-transparent p-0 text-xs font-bold text-accent-text underline disabled:text-faint disabled:no-underline"
            >
              {t('page_models.exclude_all')}
            </button>
          )}
        </div>
        <div role="list" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {issues.length === 0 && (
            <p className="m-0 py-2 text-xs text-muted">
              {running ? t('page_models.issues_wait') : t('page_models.no_issues')}
            </p>
          )}
          {issues.map((issue, index) => (
            <div
              role="listitem"
              key={`${issue.material_id ?? 'project'}-${index}`}
              className="flex items-start gap-1 rounded-[12px] bg-field py-2 pr-1.5 pl-3"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span
                  className="truncate text-[13px] font-bold"
                  title={issue.file_name ?? undefined}
                >
                  {issue.file_name ?? t('page_models.voice_caption')}
                </span>
                <span className="text-xs break-words text-muted">
                  {isMessage(issue.reason) ? translateMessage(t, issue.reason) : ''}
                </span>
              </div>
              <IconButton
                label={t('page_models.edit_recording')}
                onClick={() => onOpenRecording(issue.material_id)}
              >
                <Edit16Regular aria-hidden />
              </IconButton>
              {issue.material_id && (
                <IconButton
                  label={t('page_models.exclude_recording')}
                  disabled={busy}
                  onClick={() => void exclude([issue.material_id as string])}
                >
                  <SubtractCircle16Regular aria-hidden />
                </IconButton>
              )}
            </div>
          ))}
        </div>
        <dl className="m-0 grid shrink-0 grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 pt-2 text-[12.5px]">
          <dt className="text-muted">{t('page_models.stat_included')}</dt>
          <dd className="m-0 text-right font-bold tabular-nums">
            {t('page_models.count_recordings', { count: included.length })}
          </dd>
          <dt className="text-muted">{t('page_models.stat_duration')}</dt>
          <dd className="m-0 text-right font-bold tabular-nums">
            {t('page_models.duration', duration)}
          </dd>
          <dt className="text-muted">{t('page_models.stat_excluded')}</dt>
          <dd className="m-0 text-right font-bold tabular-nums">
            {t('page_models.count_recordings', {
              count: project.materials.length - included.length,
            })}
          </dd>
        </dl>
        <p className="m-0 shrink-0 text-xs break-words text-muted">{t('page_models.data_note')}</p>
      </section>

      <LogDialog taskId={log} onClose={() => setLog(null)} />
    </div>
  )
}

function StepMark({ state, index }: { state: StepState; index: number }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-[26px] shrink-0 items-center justify-center rounded-pill text-xs font-extrabold',
        state === 'done' && 'bg-success-bg text-success-fg',
        state === 'active' && 'bg-accent text-white',
        state === 'failed' && 'bg-danger-fg text-white',
        state === 'pending' && 'bg-fill-strong text-fg-4',
      )}
    >
      {state === 'done' ? (
        <Checkmark12Filled />
      ) : state === 'failed' ? (
        <Dismiss12Regular />
      ) : (
        index + 1
      )}
    </span>
  )
}
