import { MoreHorizontal16Regular } from '@fluentui/react-icons'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import { showApiError } from '@/api/messages'
import { useEnvironment, useResources } from '@/api/resources'
import { forceStopTask, taskDetail } from '@/api/settings'
import type { Schema } from '@/api/types'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { confirm } from '@/components/ui/confirm'
import { Menu, MenuItem } from '@/components/ui/menu'
import { Popover } from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import { formatProgress } from '@/features/start/format'
import { DOWNLOAD_KINDS } from '@/features/start/logic'
import { useTaskDetail } from '@/features/start/useTaskDetail'
import { useBackendStore } from '@/stores/backend'
import { laneOf, laneTasks, useTaskStore, type RunningTask } from '@/stores/tasks'
import { LoadedModel } from './LoadedModel'
import { destinationOf, percentOf } from './statusState'
import { taskKindKey } from './taskKind'

const ACTION_NAMES: Record<string, string> = {
  verify: 'tasks.verify_resources',
  repair: 'tasks.repair_resources',
}

const MB_KINDS = new Set([...DOWNLOAD_KINDS, 'import_models', 'export_models'])

const shortGpuName = (name: string) => name.replace(/^NVIDIA\s+(GeForce\s+)?/, '')

const PILL =
  'flex h-7 min-w-0 items-center gap-[7px] rounded-pill border-0 bg-surface px-3 text-xs ' +
  'text-fg-4 enabled:hover:shade'

function Dot({ busy, down }: { busy?: boolean; down?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'size-[7px] shrink-0 rounded-pill',
        down ? 'bg-danger-fg' : busy ? 'bg-accent-deep' : 'bg-success-solid',
      )}
    />
  )
}

/** The backend is starting or has stopped: nothing it reported still holds. The banner below
 * the title bar offers the restart. */
function Offline({ exited }: { exited: boolean }) {
  const { t } = useTranslation()
  const label = t(exited ? 'app_shell.status_stopped' : 'app_shell.status_starting')
  return (
    <span role="status" className={PILL}>
      <Dot busy={!exited} down={exited} />
      <span className="shrink-0 font-bold whitespace-nowrap text-fg">{label}</span>
    </span>
  )
}

const Divider = () => (
  <span aria-hidden className="shrink-0 text-track-strong">
    |
  </span>
)

/** The graphics card and its memory, and whether a base model is there. */
function useDevice() {
  const { t } = useTranslation()
  const environment = useEnvironment().data
  const resources = useResources().data
  const card: string[] = []
  if (environment) {
    const gpu = environment.device.gpu
    card.push(gpu ? shortGpuName(gpu.name) : t('app_shell.device_no_gpu'))
    if (gpu && environment.card_memory_gb) {
      card.push(t('app_shell.device_memory', { size: environment.card_memory_gb }))
    }
  }
  const base =
    resources &&
    t(resources.speech_ready ? 'app_shell.device_base_ready' : 'app_shell.device_base_missing')
  return { card: card.join(' · '), base }
}

function Idle() {
  const { t } = useTranslation()
  const { card, base } = useDevice()
  const summary = [card, base].filter(Boolean).join(' · ')
  return (
    <Popover
      side="bottom"
      align="end"
      aria-label={t('app_shell.status_label')}
      className="w-72"
      trigger={
        <button
          type="button"
          className={PILL}
          aria-label={`${t('app_shell.status_ready')} · ${summary}`}
        >
          <Dot />
          <span className="shrink-0 font-bold whitespace-nowrap text-fg">
            {t('app_shell.status_ready')}
          </span>
          {card && (
            <>
              <Divider />
              <span className="min-w-0 truncate whitespace-nowrap">{card}</span>
            </>
          )}
        </button>
      }
    >
      <div className="flex flex-col gap-1.5 text-[12.5px]">
        <span className="flex items-center gap-1.5 font-bold">
          <Dot />
          {t('app_shell.status_ready')}
        </span>
        {card && <span className="text-fg-3">{card}</span>}
        {base && <span className="text-fg-3">{base}</span>}
        <LoadedModel />
      </div>
    </Popover>
  )
}

function stateKey(status: RunningTask['status']): string | null {
  if (status === 'saving') return 'app_shell.task_saving'
  if (status === 'stopping') return 'app_shell.task_stopping'
  if (status === 'queued') return 'app_shell.task_queued'
  return null
}

function Running({ task }: { task: RunningTask }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const action = useTaskDetail(task.kind === 'resources' ? task.id : undefined)?.action
  const name = t((action && ACTION_NAMES[action]) || taskKindKey(task.kind))
  const percent = percentOf(task)
  const state = stateKey(task.status)

  const detail: string[] = []
  if (task.total > 0) {
    if (MB_KINDS.has(task.kind)) detail.push(formatProgress(task.step * 1e6, task.total * 1e6))
    else if (task.kind === 'train') {
      detail.push(t('app_shell.task_steps', { step: task.step, total: task.total }))
    } else detail.push(`${task.step} / ${task.total}`)
  }
  if (task.kind === 'train' && task.loss !== undefined) {
    detail.push(`loss ${task.loss.toFixed(3)}`)
  }
  if (percent !== null && task.kind !== 'train') detail.push(`${percent}%`)
  const details = detail.join(' · ')

  const view = async () => {
    setOpen(false)
    let projectId: string | undefined
    try {
      const { project } = await taskDetail(task.id)
      if (project) {
        const list = await api.get<Schema<'ProjectList'>>('/v1/projects')
        projectId = list.projects.find((candidate) => candidate.root === project)?.id
      }
    } catch {
      // Without the record the page for the task's kind is still the right one.
    }
    await navigate(destinationOf(task.kind, projectId))
  }

  const stop = async () => {
    useTaskStore.getState().setStatus(task.id, 'stopping')
    try {
      // It stops at the next safe point; training saves a checkpoint first.
      await api.cancelTask(task.id)
    } catch (error) {
      useTaskStore.getState().setStatus(task.id, task.status)
      showApiError(t, t('app_shell.toast_stop_failed'), error)
    }
  }

  const forceStop = async () => {
    setOpen(false)
    const confirmed = await confirm({
      title: t('app_shell.force_stop_title', { task: name }),
      description: t('app_shell.force_stop_message'),
      confirmLabel: t('app_shell.force_stop'),
      danger: true,
    })
    if (!confirmed) return
    try {
      await forceStopTask(task.id)
    } catch (error) {
      showApiError(t, t('app_shell.toast_stop_failed'), error)
    }
  }

  const stopLabel = t(
    task.kind === 'train' ? 'app_shell.task_save_and_stop' : 'app_shell.task_stop',
  )

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      side="bottom"
      align="end"
      aria-label={name}
      className="w-80"
      trigger={
        <button
          type="button"
          className={PILL}
          aria-label={[name, state && t(state), details].filter(Boolean).join(' · ')}
        >
          <Dot busy />
          <span className="shrink-0 font-bold whitespace-nowrap text-fg">{name}</span>
          {state && <span className="shrink-0 whitespace-nowrap text-muted">{t(state)}</span>}
          <Progress value={percent} label={name} className="w-14 shrink-0" />
          {details && <span className="min-w-0 truncate whitespace-nowrap">{details}</span>}
        </button>
      }
    >
      <div className="flex flex-col gap-3 text-[12.5px]">
        <span className="flex items-center gap-1.5 font-bold">
          <Dot busy />
          {name}
          {state && <span className="font-medium text-muted">{t(state)}</span>}
        </span>
        <Progress value={percent} label={name} />
        {details && <span className="text-fg-3">{details}</span>}
        <div className="flex items-center justify-end gap-2">
          <Button size="sm" onClick={() => void view()}>
            {t('app_shell.task_view')}
          </Button>
          <Button size="sm" disabled={task.status === 'stopping'} onClick={() => void stop()}>
            {stopLabel}
          </Button>
          <Menu
            align="end"
            trigger={
              <Button size="sm" className="px-1.5" aria-label={t('ui.more')}>
                <MoreHorizontal16Regular aria-hidden />
              </Button>
            }
          >
            <MenuItem danger onClick={() => void forceStop()}>
              {t('app_shell.force_stop')}
            </MenuItem>
          </Menu>
        </div>
        {/* Compute work beside it needs the model. */}
        {laneOf(task.kind) === 'download' && <LoadedModel />}
      </div>
    </Popover>
  )
}

/** The pills in the title bar: that the app is ready, on which card, or what runs, one pill for
 * the compute work and one for a download beside it. Each opens the details, and for a task its
 * actions. */
export function StatusButton() {
  const { t } = useTranslation()
  const tasks = useTaskStore((state) => state.tasks)
  const running = laneTasks(tasks)
  const backend = useBackendStore((state) => state.status)
  return (
    <section aria-label={t('app_shell.status_label')} className="flex min-w-0 gap-1.5">
      {backend !== 'ready' ? (
        <Offline exited={backend === 'exited'} />
      ) : running.length > 0 ? (
        running.map((task) => <Running key={task.id} task={task} />)
      ) : (
        <Idle />
      )}
    </section>
  )
}
