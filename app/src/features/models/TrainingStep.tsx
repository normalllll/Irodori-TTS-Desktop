import { Add16Regular, MoreHorizontal20Regular } from '@fluentui/react-icons'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { exportLoraModel, loraModelKeys } from '@/api/loraModels'
import { isMessage, showApiError, translateMessage } from '@/api/messages'
import { forceStopTask, type Project, type TaskView } from '@/api/projects'
import { useTaskEvents } from '@/api/taskEvents'
import {
  checkpointsQuery,
  deleteRun,
  registerCheckpoint,
  resumeRun,
  runFilePath,
  runKeys,
  sampleCheckpoint,
  seriesQuery,
  stopRun,
  type Checkpoint,
  type Run,
} from '@/api/training'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { confirm } from '@/components/ui/confirm'
import { Dialog, DialogClose } from '@/components/ui/dialog'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { TextField } from '@/components/ui/text-field'
import { MiniWaveform } from '@/features/audio/MiniWaveform'
import { pickSaveFile, revealPath } from '@/platform/files'
import { LogDialog } from './LogDialog'
import { LossChart } from './LossChart'
import { useBusy } from './data'
import { NewRunForm } from './NewRunForm'
import {
  formatLearningRate,
  mergeLoss,
  runPhase,
  runTone,
  LORA_MODEL_PROBLEM_TEXT,
  loraModelProblem,
} from './state'
import { PlayButton, SectionLabel, TONE_DOT, WELL } from './ui'
import { usePlayer } from './usePlayer'

/** `null` shows the run that trains or the newest; `new` shows the new-run form. */
export type RunSelection = string | 'new' | null

export function selectedRun(
  runs: readonly Run[] | undefined,
  selection: RunSelection,
): Run | undefined {
  if (!runs?.length || selection === 'new') return undefined
  return (
    runs.find((run) => run.id === selection) ??
    runs.find((run) => run.training) ??
    [...runs].sort((a, b) => b.created.localeCompare(a.created))[0]
  )
}

/** The runs as pills in the page's title row, newest first, and the new training button. */
export function RunSwitcher({
  runs,
  current,
  creating,
  onSelect,
}: {
  runs: readonly Run[]
  current: Run | undefined
  creating: boolean
  onSelect: (selection: RunSelection) => void
}) {
  const { t } = useTranslation()
  const ordered = [...runs].sort((a, b) => b.created.localeCompare(a.created))
  const shown = ordered.slice(0, 3)
  if (current && !shown.includes(current)) shown[2] = current
  const rest = ordered.filter((run) => !shown.includes(run))
  return (
    <div
      role="group"
      aria-label={t('page_models.runs_label')}
      className="flex min-w-0 shrink items-center gap-1 rounded-pill bg-fill p-1"
    >
      {shown.map((run) => (
        <button
          key={run.id}
          type="button"
          aria-pressed={!creating && run.id === current?.id}
          onClick={() => onSelect(run.id)}
          title={run.name}
          className={cn(
            'flex h-[29px] min-w-16 items-center gap-1.5 rounded-pill border-0 px-3 text-[12.5px] font-bold',
            !creating && run.id === current?.id
              ? 'bg-raised text-accent-text shadow-control'
              : 'bg-transparent text-fg-2 hover:text-fg',
          )}
        >
          <span
            aria-hidden
            className={cn('size-[7px] shrink-0 rounded-pill', TONE_DOT[runTone(run)])}
          />
          <span className="max-w-28 truncate">{run.name}</span>
        </button>
      ))}
      {rest.length > 0 && (
        <Menu
          align="end"
          trigger={
            <button
              type="button"
              className="h-[29px] shrink-0 rounded-pill border-0 bg-transparent px-2.5 text-[12.5px] font-bold text-fg-2"
            >
              {t('page_models.more_runs', { count: rest.length })}
            </button>
          }
        >
          {rest.map((run) => (
            <MenuItem key={run.id} onClick={() => onSelect(run.id)}>
              <span
                aria-hidden
                className={cn('size-[7px] shrink-0 rounded-pill', TONE_DOT[runTone(run)])}
              />
              <span className="max-w-64 truncate">{run.name}</span>
            </MenuItem>
          ))}
        </Menu>
      )}
      <button
        type="button"
        aria-pressed={creating}
        onClick={() => onSelect('new')}
        className="flex h-[29px] shrink-0 items-center gap-1 rounded-pill border-0 bg-accent px-3 text-[12.5px] font-bold whitespace-nowrap text-white"
      >
        <Add16Regular aria-hidden className="size-3.5" />
        {t('page_models.new_run')}
      </button>
    </div>
  )
}

export interface TrainingStepProps {
  project: Project
  runs: readonly Run[]
  selection: RunSelection
  onSelect: (selection: RunSelection) => void
  task: TaskView | undefined
  busy: boolean
  onPreprocess: () => void
}

export function TrainingStep({
  project,
  runs,
  selection,
  onSelect,
  task,
  busy,
  onPreprocess,
}: TrainingStepProps) {
  const { t } = useTranslation()
  const run = selectedRun(runs, selection)

  // The run list follows the task list: the form does not come back in between.
  const awaitingRun =
    task?.kind === 'train' &&
    !runs.some((item) => item.run_root.toLowerCase() === task.run?.toLowerCase())

  if (task?.kind === 'initialize' || awaitingRun) {
    return (
      <section className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="m-0 text-base font-extrabold">{t('page_models.preprocessing_then_train')}</p>
        <p className="m-0 text-[13px] text-fg-4">
          {task.total
            ? t('page_models.progress_items', { step: task.step, total: task.total })
            : t('page_models.pre_starting')}
        </p>
        <Button size="pill" onClick={onPreprocess}>
          {t('page_models.show_preprocess')}
        </Button>
      </section>
    )
  }

  if (!run) {
    return (
      <NewRunForm
        key={project.id}
        project={project}
        runs={runs}
        busy={busy}
        onCancel={runs.length ? () => onSelect(null) : undefined}
        onStarted={(id) => onSelect(id)}
      />
    )
  }
  return <RunDetail key={run.id} project={project} run={run} task={task} onSelect={onSelect} />
}

function RunDetail({
  project,
  run,
  task,
  onSelect,
}: {
  project: Project
  run: Run
  task: TaskView | undefined
  onSelect: (selection: RunSelection) => void
}) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const navigate = useNavigate()
  const phase = runPhase(run)
  const runTask =
    task?.kind === 'train' && task.run?.toLowerCase() === run.run_root.toLowerCase()
      ? task
      : undefined
  const training = phase === 'training'
  const busy = useBusy()
  const { data: series } = useQuery({
    ...seriesQuery(project.id, run.id),
    refetchInterval: training ? 30_000 : false,
  })
  const { data: checkpointList } = useQuery(checkpointsQuery(project.id, run.id))
  const [live, setLive] = useState<[number, number][]>([])
  const [liveStep, setLiveStep] = useState<number | null>(null)
  const [log, setLog] = useState<string | null>(null)
  // The task a stop was asked for; resuming starts a new task, which is not stopping.
  const [stoppingTask, setStoppingTask] = useState<string | null>(null)

  const taskId = runTask?.id ?? null
  useTaskEvents(
    (event) => {
      if (event.task_id !== taskId) return
      if (event.event === 'progress' && typeof event.step === 'number') {
        setLiveStep(event.step)
        if (typeof event.loss === 'number')
          setLive((points) => [...points, [event.step as number, event.loss as number]])
      }
      if (event.event === 'stopping') setStoppingTask(event.task_id)
    },
    [taskId],
  )

  // A stop request only matters while the run still trains.
  const stoppingNow = training && taskId !== null && stoppingTask === taskId

  const points = useMemo(() => mergeLoss(series?.points ?? [], live), [series, live])
  const total = run.max_steps ?? run.config?.train?.max_steps ?? Math.max(run.step, 1)
  const step = Math.max(run.step, liveStep ?? 0, runTask?.step ?? 0)
  const percent = Math.min(100, (step / Math.max(total, 1)) * 100)
  const checkpoints = useMemo(
    () => [...(checkpointList?.checkpoints ?? [])].sort((a, b) => a.step - b.step),
    [checkpointList],
  )
  const [picked, setPicked] = useState<string | null>(null)
  const pickedIndex = Math.max(
    0,
    picked ? checkpoints.findIndex((item) => item.path === picked) : checkpoints.length - 1,
  )
  const eta = runTask?.eta_seconds ?? series?.tasks.find((entry) => !entry.ended)?.eta_seconds
  const first = points[0]?.[1]
  const last = points.at(-1)?.[1]
  const lastTask = series?.tasks.at(-1)
  const train = run.config?.train ?? {}

  const statusText = t(`page_models.run_${phase}`)
  const failure = run.error && isMessage(run.error) ? translateMessage(t, run.error) : null
  const blocked =
    run.resume_blocked && isMessage(run.resume_blocked)
      ? translateMessage(t, run.resume_blocked)
      : null
  const problem = loraModelProblem(run)
  const problemReason =
    problem && isMessage(run.base_problem) ? translateMessage(t, run.base_problem) : null

  const refreshRuns = () => {
    void client.invalidateQueries({ queryKey: runKeys.all(project.id) })
    void client.invalidateQueries({ queryKey: loraModelKeys.all })
  }

  const stop = async () => {
    setStoppingTask(taskId)
    try {
      await stopRun(project.id, run.id)
    } catch (error) {
      setStoppingTask(null)
      showApiError(t, t('page_models.stop_failed'), error)
    }
  }

  const resume = async () => {
    try {
      await resumeRun(project.id, run.id)
      refreshRuns()
    } catch (error) {
      showApiError(t, t('page_models.resume_failed'), error)
    }
  }

  const generate = () => void navigate({ to: '/generate', search: { loraModel: run.id } })

  const remove = async () => {
    const ok = await confirm({
      title: t('page_models.delete_run_title', { name: run.name }),
      description: t('page_models.delete_run_description'),
      confirmLabel: t('page_models.delete_run_confirm'),
      danger: true,
    })
    if (!ok) return
    try {
      await deleteRun(project.id, run.id)
      onSelect(null)
      refreshRuns()
    } catch (error) {
      showApiError(t, t('page_models.delete_failed'), error)
    }
  }

  const exportPack = async () => {
    const destination = await pickSaveFile({
      defaultPath: `${run.name}-LoRA.zip`,
      filters: [{ name: t('page_models.model_package'), extensions: ['zip'] }],
    })
    if (!destination) return
    try {
      await exportLoraModel(run.id, destination)
    } catch (error) {
      showApiError(t, t('page_models.export_failed'), error)
    }
  }

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => Math.round(total * fraction))

  return (
    <>
      <section
        aria-label={t('page_models.track_label')}
        className="flex shrink-0 flex-col gap-3.5 px-1 pt-2 pb-2"
      >
        <div className="flex items-end gap-5">
          <div className="flex min-w-0 shrink-0 flex-col gap-1">
            <span className="truncate text-[12.5px] font-bold text-muted" title={run.name}>
              {t('page_models.run_heading', { name: run.name, status: statusText })}
            </span>
            <span className="font-display text-[40px] leading-none font-extrabold tracking-[-0.02em] tabular-nums">
              {step}
              <span className="text-xl font-semibold text-muted">
                {' '}
                {t('page_models.of_steps', { total })}
              </span>
            </span>
          </div>
          <p className="m-0 min-w-0 flex-1 pb-1 text-sm leading-relaxed break-words text-fg-2">
            {failure ? (
              <span className="font-bold text-danger-text select-text">{failure}</span>
            ) : problem ? (
              <span className="select-text">
                <b className="text-sound-raw">{t(LORA_MODEL_PROBLEM_TEXT[problem])}</b>
                <span className="block text-[12.5px] text-fg-4">{problemReason}</span>
              </span>
            ) : first !== undefined && last !== undefined ? (
              <>
                {t('page_models.loss_from', { from: first.toFixed(2) })}{' '}
                <b className="text-accent-text">{last.toFixed(3)}</b>
                {training && eta ? (
                  <>
                    {t('page_models.eta_prefix')}
                    <b className="text-fg">
                      {t('page_models.eta_minutes', { count: Math.max(1, Math.round(eta / 60)) })}
                    </b>
                  </>
                ) : null}
              </>
            ) : (
              <span className="text-muted">
                {training ? t('page_models.waiting_for_loss') : t('page_models.no_loss')}
              </span>
            )}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            {training ? (
              <Button size="pill" disabled={stoppingNow} onClick={() => void stop()}>
                {stoppingNow
                  ? t('page_models.saving_and_stopping')
                  : t('page_models.save_and_stop')}
              </Button>
            ) : phase === 'stopped' ? (
              <Button
                size="pill"
                disabled={!!blocked || !!problem || !run.checkpoint}
                onClick={() => void resume()}
              >
                {t('page_models.resume')}
              </Button>
            ) : null}
            <Button
              variant="primary"
              size="pill"
              disabled={!!problem || !run.checkpoint}
              onClick={generate}
            >
              {phase === 'completed'
                ? t('page_models.use_for_generation')
                : t('page_models.generate_with_latest')}
            </Button>
            <Menu
              align="end"
              trigger={
                <button
                  type="button"
                  aria-label={t('ui.more')}
                  className="flex size-[34px] items-center justify-center rounded-pill border-0 bg-fill-strong p-0 text-fg"
                >
                  <MoreHorizontal20Regular aria-hidden />
                </button>
              }
            >
              <MenuItem onClick={() => void revealPath(run.run_root)}>
                {t('page_models.open_folder')}
              </MenuItem>
              <MenuItem disabled={!run.checkpoint} onClick={() => void exportPack()}>
                {t('page_models.export_pack')}
              </MenuItem>
              <MenuItem disabled={!lastTask} onClick={() => lastTask && setLog(lastTask.id)}>
                {t('page_models.view_log')}
              </MenuItem>
              <MenuSeparator />
              {training && runTask ? (
                <MenuItem
                  danger
                  onClick={() =>
                    void forceStopTask(runTask.id).catch((error: unknown) =>
                      showApiError(t, t('page_models.stop_failed'), error),
                    )
                  }
                >
                  {t('page_models.force_stop')}
                </MenuItem>
              ) : (
                <MenuItem danger onClick={() => void remove()}>
                  {t('page_models.delete_run')}
                </MenuItem>
              )}
            </Menu>
          </div>
        </div>

        {/* A low window takes its height from the chart, so the samples below keep two rows. The
            margin keeps the knobs at either end on the sheet. */}
        <div className="relative mx-3 h-[clamp(140px,calc(100dvh-534px),190px)]">
          <LossChart points={points} total={total} className="absolute inset-x-0 top-0 bottom-10" />
          <div className="absolute inset-x-0 bottom-5 h-1.5 rounded-[3px] bg-border">
            <div
              className="h-1.5 rounded-[3px] bg-accent transition-[width] duration-500"
              style={{ width: `${percent}%` }}
            />
          </div>
          {training && (
            <span
              aria-hidden
              className="absolute bottom-4 -ml-[7px] size-3.5 rounded-pill bg-surface shadow-[inset_0_0_0_3px_var(--accent)]"
              style={{ left: `${percent}%` }}
            />
          )}
          {checkpoints.map((checkpoint, index) => {
            const active = index === pickedIndex
            return (
              <button
                key={checkpoint.path}
                type="button"
                aria-label={t('page_models.checkpoint_named', { step: checkpoint.step })}
                aria-pressed={active}
                onClick={() => setPicked(checkpoint.path)}
                className={cn(
                  'absolute bottom-2.5 -ml-[13px] size-[26px] cursor-pointer rounded-pill border-[3px] border-solid border-surface p-0 shadow-knob transition-[transform,background-color] duration-200',
                  active ? 'scale-[1.15] bg-pink' : 'scale-[0.8] bg-border-dashed',
                )}
                style={{ left: `${Math.min(100, (checkpoint.step / Math.max(total, 1)) * 100)}%` }}
              />
            )
          })}
        </div>
        <div className="mx-3 flex justify-between font-display text-[11.5px] font-semibold text-muted tabular-nums">
          {ticks.map((tick, index) => (
            <span key={index}>
              {index === ticks.length - 1 ? t('page_models.steps_value', { step: tick }) : tick}
            </span>
          ))}
        </div>
      </section>

      <div className="flex min-h-0 flex-1 gap-[18px]">
        <Samples
          project={project}
          run={run}
          checkpoints={checkpoints}
          pickedIndex={pickedIndex}
          // While its own run trains, a run can sample by pausing it; any other task makes
          // the sample wait.
          canSample={training ? !!checkpointList?.can_sample_during_training : !busy}
          unusable={!!problem}
        />
        <section
          aria-label={t('page_models.run_settings')}
          className={cn(
            WELL,
            'flex w-[320px] shrink-0 flex-col gap-2.5 overflow-hidden px-[18px] py-4 max-[1180px]:w-[280px]',
          )}
        >
          <div className="flex items-center gap-2">
            <SectionLabel>{t('page_models.run_settings')}</SectionLabel>
            <button
              type="button"
              disabled={!lastTask}
              onClick={() => lastTask && setLog(lastTask.id)}
              className="border-0 bg-transparent p-0 text-xs font-bold text-accent-text underline disabled:text-faint disabled:no-underline"
            >
              {t('page_models.view_log')}
            </button>
          </div>
          <dl className="m-0 flex min-h-0 flex-1 flex-col overflow-y-auto">
            {[
              [t('page_models.setting_base'), run.base?.name ?? run.base_id ?? '–'],
              [t('page_models.setting_method'), `LoRA · r${train.lora_r ?? '?'}`],
              [
                t('page_models.field_learning_rate'),
                formatLearningRate(train.learning_rate) || '–',
              ],
              [t('page_models.field_batch_size'), train.batch_size ?? '–'],
              [
                t('page_models.setting_recordings'),
                project.initialization?.count != null
                  ? t('page_models.count_recordings', { count: project.initialization.count })
                  : '–',
              ],
              [t('page_models.setting_precision'), train.precision ?? '–'],
              [
                t('page_models.setting_save_every'),
                train.save_every ? t('page_models.every_steps', { count: train.save_every }) : '–',
              ],
              [
                t('page_models.setting_created'),
                new Date(run.created).toLocaleString(i18n.language),
              ],
            ].map(([key, value]) => (
              <div key={String(key)} className="flex shrink-0 items-center gap-2 py-[5px]">
                <dt className="min-w-0 flex-1 text-[12.5px] text-muted">{key}</dt>
                <dd className="m-0 font-display text-[13px] font-bold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="m-0 shrink-0 text-xs break-words text-muted">
            {blocked ?? (problem ? null : t(`page_models.run_note_${phase}`))}
          </p>
        </section>
      </div>
      <LogDialog taskId={log} onClose={() => setLog(null)} />
    </>
  )
}

/** Three samples of the same sentence: the picked checkpoint, the one before and the first. */
function Samples({
  project,
  run,
  checkpoints,
  pickedIndex,
  canSample,
  unusable,
}: {
  project: Project
  run: Run
  checkpoints: readonly Checkpoint[]
  pickedIndex: number
  canSample: boolean
  /** No installed base model runs the checkpoints, so nothing can be made from them. */
  unusable: boolean
}) {
  const { t } = useTranslation()
  const order = [pickedIndex, pickedIndex - 1, 0].filter(
    (value, index, all) => value >= 0 && value < checkpoints.length && all.indexOf(value) === index,
  )
  const text = checkpoints.find((item) => item.sample_text)?.sample_text
  // A sample made here is the task the others wait for; the wait hint is for other tasks.
  const [samplingHere, setSamplingHere] = useState(false)
  return (
    <section
      aria-label={t('page_models.samples')}
      className={cn(WELL, 'flex min-w-0 flex-1 flex-col gap-3 overflow-hidden px-[18px] py-4')}
    >
      <div className="flex items-center gap-2.5">
        <SectionLabel>{t('page_models.samples')}</SectionLabel>
        <span className="truncate text-xs text-muted">{t('page_models.samples_hint')}</span>
      </div>
      {text && (
        <div
          lang="ja"
          className="shrink-0 rounded-[12px] bg-field px-3 py-2 font-ja text-sm font-medium text-fg-2"
        >
          {text}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto">
        {checkpoints.length === 0 && (
          <p className="m-0 text-xs text-muted">{t('page_models.no_checkpoints')}</p>
        )}
        {order.map((index, position) => (
          <SampleRow
            key={checkpoints[index]?.path}
            project={project}
            run={run}
            checkpoint={checkpoints[index] as Checkpoint}
            primary={position === 0}
            canSample={canSample}
            unusable={unusable}
            onSampling={setSamplingHere}
          />
        ))}
        {!unusable &&
          !canSample &&
          !samplingHere &&
          order.some((index) => !checkpoints[index]?.sample) && (
            <p className="m-0 text-xs text-muted">{t('page_models.sample_wait_for_task')}</p>
          )}
      </div>
    </section>
  )
}

function SampleRow({
  project,
  run,
  checkpoint,
  primary,
  canSample,
  unusable,
  onSampling,
}: {
  project: Project
  run: Run
  checkpoint: Checkpoint
  primary: boolean
  canSample: boolean
  unusable: boolean
  onSampling: (active: boolean) => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const path = checkpoint.sample ? runFilePath(project.id, run, checkpoint.sample) : null
  const player = usePlayer(path)
  const [sampling, setSampling] = useState<string | null>(null)
  const [register, setRegister] = useState(false)
  const [name, setName] = useState(`${run.name} · ${checkpoint.step}`)
  const [saved, setSaved] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const [width, setWidth] = useState(200)

  useEffect(() => {
    const element = box.current
    if (!element) return
    const observer = new ResizeObserver(() =>
      setWidth(Math.max(40, Math.floor(element.clientWidth))),
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useTaskEvents(
    (event) => {
      if (event.task_id !== sampling) return
      if (event.event === 'result' || event.event === 'error' || event.event === 'cancelled') {
        setSampling(null)
        onSampling(false)
        void client.invalidateQueries({ queryKey: runKeys.checkpoints(project.id, run.id) })
        if (event.event === 'error' && isMessage(event.message)) {
          showApiError(
            t,
            t('page_models.sample_failed'),
            new Error(translateMessage(t, event.message)),
          )
        }
      }
    },
    [sampling],
  )

  const sample = async () => {
    try {
      const { task_id } = await sampleCheckpoint(project.id, run.id, checkpoint.path)
      setSampling(task_id)
      onSampling(true)
    } catch (error) {
      showApiError(t, t('page_models.sample_failed'), error)
    }
  }

  const save = async () => {
    try {
      await registerCheckpoint(project.id, run.id, checkpoint.path, name.trim())
      setRegister(false)
      setSaved(true)
      void client.invalidateQueries({ queryKey: loraModelKeys.all })
    } catch (error) {
      showApiError(t, t('page_models.register_failed'), error)
    }
  }

  return (
    <div
      className={cn(
        'flex shrink-0 items-center gap-3 rounded-[14px] px-2.5 py-2 transition-colors duration-200',
        primary ? 'bg-tone-soft shadow-[inset_0_0_0_2px_var(--pink)]' : 'bg-field',
      )}
    >
      <PlayButton
        playing={player.playing}
        disabled={!path}
        onClick={() => void player.toggle()}
        label={t('page_models.play_named', {
          name: t('page_models.steps_value', { step: checkpoint.step }),
        })}
        className={primary ? 'bg-pink' : 'bg-fg dark:bg-fill-strong dark:text-fg'}
      />
      <span className="min-w-[72px] shrink-0 font-display text-[13.5px] font-extrabold whitespace-nowrap tabular-nums">
        {t('page_models.steps_value', { step: checkpoint.step })}
      </span>
      <span ref={box} className="flex h-[26px] min-w-0 flex-1 items-center overflow-hidden">
        {path ? (
          <MiniWaveform
            path={path}
            width={width}
            height={26}
            color={primary ? '--pink' : '--track-strong'}
            progress={player.progress}
            onSeek={player.seek}
          />
        ) : (
          <Button
            size="xs"
            className="bg-surface"
            disabled={unusable || !!sampling || !canSample}
            onClick={() => void sample()}
          >
            {sampling ? t('page_models.sampling') : t('page_models.make_sample')}
          </Button>
        )}
      </span>
      <Button
        size="sm"
        className="h-[30px] rounded-pill bg-fill-strong"
        disabled={unusable || saved}
        onClick={() => setRegister(true)}
      >
        {saved ? t('page_models.saved_as_model') : t('page_models.save_as_model')}
      </Button>
      <Dialog
        open={register}
        onOpenChange={setRegister}
        title={t('page_models.save_as_model')}
        description={t('page_models.save_as_model_hint')}
        footer={
          <>
            <DialogClose render={<Button size="pill">{t('ui.cancel')}</Button>} />
            <Button
              variant="primary"
              size="pill"
              disabled={!name.trim()}
              onClick={() => void save()}
            >
              {t('page_models.save')}
            </Button>
          </>
        }
      >
        <TextField
          label={t('page_models.model_name')}
          value={name}
          maxLength={200}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && name.trim() && void save()}
        />
      </Dialog>
    </div>
  )
}
