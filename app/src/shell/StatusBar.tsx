import { MoreHorizontal16Regular } from '@fluentui/react-icons'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import { showApiError } from '@/api/messages'
import { useEnvironment, useResources } from '@/api/resources'
import { forceStopTask, stopCurrentTask, taskDetail } from '@/api/settings'
import type { Schema } from '@/api/types'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { Menu, MenuItem } from '@/components/ui/menu'
import { Progress } from '@/components/ui/progress'
import { formatProgress } from '@/features/start/format'
import { DOWNLOAD_KINDS } from '@/features/start/logic'
import { useTaskDetail } from '@/features/start/useTaskDetail'
import { useTaskStore, type RunningTask } from '@/stores/tasks'
import { destinationOf, percentOf, pickTask } from './statusState'
import { taskKindKey } from './taskKind'

const ACTION_NAMES: Record<string, string> = {
  verify: 'tasks.verify_resources',
  repair: 'tasks.repair_resources',
}

const MB_KINDS = new Set([...DOWNLOAD_KINDS, 'import_models', 'export_models'])

const shortGpuName = (name: string) => name.replace(/^NVIDIA\s+(GeForce\s+)?/, '')

function Device() {
  const { t } = useTranslation()
  const environment = useEnvironment().data
  const resources = useResources().data
  const parts: string[] = []
  if (environment) {
    const gpu = environment.device.gpu
    parts.push(gpu ? shortGpuName(gpu.name) : t('app_shell.device_no_gpu'))
    if (gpu && environment.card_memory_gb) {
      parts.push(t('app_shell.device_memory', { size: environment.card_memory_gb }))
    }
  }
  if (resources) {
    parts.push(
      t(resources.speech_ready ? 'app_shell.device_base_ready' : 'app_shell.device_base_missing'),
    )
  }
  return (
    <>
      <span className="flex shrink-0 items-center gap-1.5 font-bold whitespace-nowrap">
        <span aria-hidden className="size-[7px] rounded-pill bg-success-solid" />
        {t('app_shell.status_ready')}
      </span>
      <span className="min-w-0 flex-1 truncate text-right" title={parts.join(' · ')}>
        {parts.join(' · ')}
      </span>
    </>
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

  const view = async () => {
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
      // Both stop at the next safe point; training saves a checkpoint first.
      await (task.kind === 'train' ? api.cancelTask(task.id) : stopCurrentTask())
    } catch (error) {
      useTaskStore.getState().setStatus(task.id, task.status)
      showApiError(t, t('app_shell.toast_stop_failed'), error)
    }
  }

  const forceStop = async () => {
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
    <>
      <span className="flex shrink-0 items-center gap-1.5 text-[12px] font-bold whitespace-nowrap">
        <span aria-hidden className="size-[7px] rounded-pill bg-accent-deep" />
        {name}
        {state && <span className="font-medium text-muted">{t(state)}</span>}
      </span>
      <Progress value={percent} label={name} className="max-w-80 min-w-16 flex-1" />
      <span className="min-w-0 truncate whitespace-nowrap" title={detail.join(' · ')}>
        {detail.join(' · ')}
      </span>
      <span className="flex-1" />
      <Button size="xs" onClick={() => void view()}>
        {t('app_shell.task_view')}
      </Button>
      <Button size="xs" disabled={task.status === 'stopping'} onClick={() => void stop()}>
        {stopLabel}
      </Button>
      <Menu
        side="top"
        align="end"
        trigger={
          <Button size="xs" className="px-1.5" aria-label={t('ui.more')}>
            <MoreHorizontal16Regular aria-hidden />
          </Button>
        }
      >
        <MenuItem danger onClick={() => void forceStop()}>
          {t('app_shell.force_stop')}
        </MenuItem>
      </Menu>
    </>
  )
}

/** The line at the foot of the window: what runs, or that nothing does. */
export function StatusBar() {
  const { t } = useTranslation()
  const tasks = useTaskStore((state) => state.tasks)
  const task = pickTask(tasks)
  return (
    <section
      aria-label={t('app_shell.status_label')}
      className="flex h-[34px] shrink-0 items-center gap-3.5 border-t border-fill-strong bg-footer pr-4 pl-6 text-[11.5px] text-muted [&>span:first-child]:text-fg"
    >
      {task ? <Running task={task} /> : <Device />}
    </section>
  )
}
