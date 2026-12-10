import type { TaskView } from '@/api/settings'
import type { TaskEvent } from '@/api/types'
import type { ModelStep } from '@/routes/router'
import { DOWNLOAD_KINDS } from '@/features/start/logic'
import type { RunningTask } from '@/stores/tasks'

/** The task the status bar describes: the newest one that is under way. */
export function pickTask(tasks: Record<string, RunningTask>): RunningTask | undefined {
  const all = Object.values(tasks)
  return all.findLast((task) => task.status !== 'queued') ?? all.at(-1)
}

export const percentOf = (task: Pick<RunningTask, 'step' | 'total'>): number | null =>
  task.total > 0 ? Math.min(100, Math.floor((task.step / task.total) * 100)) : null

export type Destination =
  | { to: '/start' }
  | { to: '/generate' }
  | { to: '/models'; search: { model?: string; step?: ModelStep } }

const PROJECT_STEPS: Record<string, ModelStep> = {
  train: 'training',
  recommend: 'training',
  initialize: 'preprocess',
  transcribe: 'recordings',
}

const START_KINDS = new Set([...DOWNLOAD_KINDS, 'import_models', 'export_models'])

/** The page that shows a task; `projectId` is that of the project it works on, if known. */
export function destinationOf(kind: string, projectId?: string): Destination {
  if (START_KINDS.has(kind)) return { to: '/start' }
  const step = PROJECT_STEPS[kind]
  if (!step) return { to: '/generate' }
  return {
    to: '/models',
    search: projectId ? { model: `project:${projectId}`, step } : {},
  }
}

const EVENT_OF_STATUS: Record<string, string> = {
  preparing: 'queued',
  running: 'running',
  saving: 'saving',
  stop_requested: 'stopping',
}

/** Events that put the tasks the backend still runs back into a store that lost them. */
export function eventsFromTasks(
  tasks: TaskView[],
  known: ReadonlySet<string> | Record<string, unknown>,
): TaskEvent[] {
  const has = (id: string) => (known instanceof Set ? known.has(id) : id in known)
  return tasks.flatMap((task) => {
    const event = EVENT_OF_STATUS[task.status]
    if (!event || has(task.id)) return []
    const loss = (task as { loss?: unknown }).loss
    return [
      {
        task_id: task.id,
        kind: task.kind,
        event,
        step: task.step,
        total: task.total,
        ...(typeof loss === 'number' && { loss }),
      },
    ]
  })
}
