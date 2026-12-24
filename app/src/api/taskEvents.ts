import { useEffect, useSyncExternalStore, type DependencyList } from 'react'
import type { TaskEvent } from './types'

export interface TaskFollow {
  step?: number
  total?: number
  loss?: number
  lr?: number
  /** A task state of the backend: `preparing`, `running`, `saving`, `stop_requested`,
   * `completed`, `stopped`, `failed` or `interrupted`. */
  status?: string
  preview_phase?: string
  /** The `result`, `error` or `cancelled` event that ended the task. */
  final: TaskEvent | null
}

type Listener = (event: TaskEvent) => void

const FINAL_EVENTS = new Set(['result', 'error', 'cancelled'])
/** How many tasks are remembered for a follower that subscribes late. */
const REMEMBERED = 50

const listeners = new Set<Listener>()
const followed = new Map<string, TaskFollow>()
const NOTHING: TaskFollow = { final: null }

function statusAfter(event: TaskEvent, previous: string | undefined): string | undefined {
  const result = event.result as { status?: unknown } | null | undefined
  if (event.event === 'result') return result?.status === 'stopped' ? 'stopped' : 'completed'
  if (typeof event.status === 'string') return event.status
  if (event.event === 'error') return 'failed'
  if (event.event === 'cancelled') return 'stopped'
  // A task asked to stop keeps saying so while it saves and winds down.
  if (previous === 'stop_requested') return previous
  if (event.event === 'saving') return 'saving'
  if (event.event === 'running' || event.event === 'progress' || event.event === 'saved') {
    return 'running'
  }
  return previous
}

function follow(previous: TaskFollow, event: TaskEvent): TaskFollow {
  const next: TaskFollow = { ...previous }
  for (const field of ['step', 'total', 'loss', 'lr'] as const) {
    const value = event[field]
    if (typeof value === 'number') next[field] = value
  }
  if (typeof event.preview_phase === 'string') next.preview_phase = event.preview_phase
  next.status = statusAfter(event, previous.status)
  if (FINAL_EVENTS.has(event.event)) next.final = event
  return next
}

/** Receives every event of `/events` until the returned function is called. */
export function onTaskEvent(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Called by the backend link for each event it receives. */
export function emitTaskEvent(event: TaskEvent): void {
  // An event without a task tells of the backend itself.
  if (event.task_id) {
    followed.set(event.task_id, follow(followed.get(event.task_id) ?? NOTHING, event))
    if (followed.size > REMEMBERED) followed.delete(followed.keys().next().value as string)
  }
  for (const listener of listeners) listener(event)
}

/** `listener` is replaced when `deps` change, as with `useEffect`. */
export function useTaskEvents(listener: Listener, deps: DependencyList): void {
  // The caller names what the listener depends on.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onTaskEvent(listener), deps)
}

/**
 * Where one task stands, including events that arrived before this was called, such as those
 * of a task that ends before the request that started it returns.
 */
export function useTaskFollow(taskId: string | null | undefined): TaskFollow {
  return useSyncExternalStore(onTaskEvent, () => (taskId && followed.get(taskId)) || NOTHING)
}
