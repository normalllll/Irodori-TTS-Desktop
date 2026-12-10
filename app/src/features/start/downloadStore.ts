import { create } from 'zustand'
import { isMessage, type Message } from '@/api/messages'
import type { TaskView } from '@/api/settings'
import type { TaskEvent } from '@/api/types'
import { DOWNLOAD_KINDS } from './logic'

export interface DownloadState {
  /** What was asked for since the app opened, and the bytes each still had to fetch. */
  requested: Record<string, number>
  /** The model the running download task reports on. */
  current: string | null
  failures: Record<string, Message>
  paused: Record<string, true>
}

export const NO_DOWNLOADS: DownloadState = {
  requested: {},
  current: null,
  failures: {},
  paused: {},
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record
  const rest = { ...record }
  delete rest[key]
  return rest
}

export function begin(state: DownloadState, requested: Record<string, number>): DownloadState {
  let { failures, paused } = state
  for (const key of Object.keys(requested)) {
    failures = without(failures, key)
    paused = without(paused, key)
  }
  return { requested, current: null, failures, paused }
}

/** Marks what was asked for and not finished as stopped by the user. */
function stopped(state: DownloadState): DownloadState {
  const paused = { ...state.paused }
  for (const key of Object.keys(state.requested)) paused[key] = true
  if (state.current) paused[state.current] = true
  return { ...state, requested: {}, current: null, paused }
}

export function reduceDownload(state: DownloadState, event: TaskEvent): DownloadState {
  if (!DOWNLOAD_KINDS.has(event.kind)) return state
  const item = typeof event.item === 'string' ? event.item : null

  if (event.event === 'error') {
    const failed = item ?? state.current ?? Object.keys(state.requested)[0] ?? null
    const message = isMessage(event.message) ? event.message : ''
    return {
      requested: {},
      current: null,
      paused: state.paused,
      failures: failed ? { ...state.failures, [failed]: message } : state.failures,
    }
  }
  if (event.event === 'cancelled') return stopped(state)
  if (event.event === 'result') {
    const result = event.result as { status?: unknown } | null | undefined
    // A completed task may be followed by the next one of its chain.
    return result?.status === 'stopped' ? stopped(state) : { ...state, current: null }
  }
  if (item === null || item === state.current) return state
  return {
    ...state,
    current: item,
    failures: without(state.failures, item),
    paused: without(state.paused, item),
  }
}

/** What the newest download in the records says, so a failure is still shown after a restart. */
export function seedFromTasks(state: DownloadState, tasks: TaskView[]): DownloadState {
  const task = tasks.find((candidate) => DOWNLOAD_KINDS.has(candidate.kind))
  const item = (task as { item?: unknown } | undefined)?.item
  if (!task || typeof item !== 'string' || !item) return state
  if (task.status === 'failed' || task.status === 'interrupted') {
    if (item in state.failures) return state
    const message: unknown = task.message
    return {
      ...state,
      failures: { ...state.failures, [item]: isMessage(message) ? message : '' },
    }
  }
  if (task.status === 'stopped' && !(item in state.paused)) {
    return { ...state, paused: { ...state.paused, [item]: true } }
  }
  return state
}

export const useDownloadStore = create<DownloadState>()(() => NO_DOWNLOADS)

export const beginDownload = (requested: Record<string, number>) =>
  useDownloadStore.setState((state) => begin(state, requested))

export const applyDownloadEvent = (event: TaskEvent) =>
  useDownloadStore.setState((state) => reduceDownload(state, event))
