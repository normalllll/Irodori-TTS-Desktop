import { create } from 'zustand'
import { isMessage, type Message } from '@/api/messages'
import type { TaskEvent } from '@/api/types'

export type TaskStatus = 'queued' | 'running' | 'saving' | 'stopping'

export interface RunningTask {
  id: string
  kind: string
  status: TaskStatus
  step: number
  total: number
  /** Training only, once the first step is done. */
  loss?: number
  /** The part of the work the step counts, for tasks that report several in turn. */
  stage?: string
}

export interface TaskFailure {
  id: string
  kind: string
  message: Message
}

type Tasks = Record<string, RunningTask>

/** Task kinds that only fetch, install or copy model files. The backend runs them in a lane of
 * their own, beside the compute lane every other kind runs in, so neither holds up the other. */
const DOWNLOAD_LANE_KINDS: ReadonlySet<string> = new Set([
  'resources',
  'models',
  'addon',
  'pytorch',
  'import_models',
  'export_models',
])

export type Lane = 'download' | 'compute'

export const laneOf = (kind: string): Lane =>
  DOWNLOAD_LANE_KINDS.has(kind) ? 'download' : 'compute'

/** The task each lane runs, compute first. */
export function laneTasks(tasks: Tasks): RunningTask[] {
  const lanes: Lane[] = ['compute', 'download']
  return lanes.flatMap((lane) => {
    const own = Object.values(tasks).filter((task) => laneOf(task.kind) === lane)
    const task = own.findLast((candidate) => candidate.status !== 'queued') ?? own.at(-1)
    return task ? [task] : []
  })
}

const FINAL_EVENTS = new Set(['result', 'error', 'cancelled'])
// Describe the worker process, not the progress of a task.
const SILENT_EVENTS = new Set(['sources', 'loaded', 'unloaded', 'model_state'])

function numberField(event: TaskEvent, field: string): number | undefined {
  const value = event[field]
  return typeof value === 'number' ? value : undefined
}

/** The running tasks after `event`; finished tasks are removed. */
export function reduceTaskEvent(tasks: Tasks, event: TaskEvent): Tasks {
  if (SILENT_EVENTS.has(event.event)) return tasks
  if (FINAL_EVENTS.has(event.event)) {
    if (!(event.task_id in tasks)) return tasks
    const rest = { ...tasks }
    delete rest[event.task_id]
    return rest
  }

  const previous = tasks[event.task_id]
  let status: TaskStatus = previous?.status ?? 'running'
  if (status !== 'stopping') {
    if (event.event === 'queued' || event.event === 'stopping' || event.event === 'saving') {
      status = event.event
    }
    // A stage is work under way, but one may be reported in the middle of a save.
    else if (event.event !== 'stage' || status === 'queued') status = 'running'
  }

  return {
    ...tasks,
    [event.task_id]: {
      id: event.task_id,
      kind: event.kind,
      status,
      step: numberField(event, 'step') ?? previous?.step ?? 0,
      total: numberField(event, 'total') ?? previous?.total ?? 0,
      loss: numberField(event, 'loss') ?? previous?.loss,
      stage: typeof event.stage === 'string' ? event.stage : previous?.stage,
    },
  }
}

export interface TaskState {
  tasks: Tasks
  failures: TaskFailure[]
  apply: (event: TaskEvent) => void
  setStatus: (taskId: string, status: TaskStatus) => void
  dismissFailure: (taskId: string) => void
  reset: () => void
}

export const useTaskStore = create<TaskState>()((set) => ({
  tasks: {},
  failures: [],
  apply: (event) =>
    set((state) => {
      const tasks = reduceTaskEvent(state.tasks, event)
      if (event.event !== 'error') return { tasks }
      const message = isMessage(event.message) ? event.message : ''
      return {
        tasks,
        failures: [...state.failures, { id: event.task_id, kind: event.kind, message }],
      }
    }),
  setStatus: (taskId, status) =>
    set((state) => {
      const task = state.tasks[taskId]
      return task ? { tasks: { ...state.tasks, [taskId]: { ...task, status } } } : state
    }),
  dismissFailure: (taskId) =>
    set((state) => ({ failures: state.failures.filter((failure) => failure.id !== taskId) })),
  reset: () => set({ tasks: {} }),
}))
