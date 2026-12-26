import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { showApiError } from '@/api/messages'
import { loraModelKeys, loraModelListQuery } from '@/api/loraModels'
import {
  initializeProject,
  projectKeys,
  projectListQuery,
  taskKeys,
  taskListQuery,
  type TaskView,
} from '@/api/projects'
import { useTaskEvents } from '@/api/taskEvents'
import { laneOf, useTaskStore } from '@/stores/tasks'
import {
  isActiveTask,
  projectState,
  projectTask,
  type ProjectState,
  type TrainedModel,
} from './state'

/** Kinds of tasks that change what this page shows. */
const PAGE_KINDS = new Set([
  'initialize',
  'train',
  'transcribe',
  'addon',
  'models',
  'preview',
  'model_sample',
  'import_models',
])
/** Events after which the page's data is read again. */
const CHANGES = new Set(['queued', 'saved', 'stopped', 'result', 'error', 'cancelled'])
/** A transcription lists its recordings and fills in their text as it goes: the projects are
 * read again on its progress, at most this often. */
const TRANSCRIPT_REFRESH_MS = 800

/** Reads projects, runs, models and tasks again when a task of the page starts or ends. */
export function useModelsRefresh(): void {
  const client = useQueryClient()
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (pending.current) clearTimeout(pending.current)
    },
    [],
  )
  useTaskEvents(
    (event) => {
      if (event.kind === 'transcribe' && event.event === 'progress' && !pending.current) {
        pending.current = setTimeout(() => {
          pending.current = null
          void client.invalidateQueries({ queryKey: projectKeys.all })
        }, TRANSCRIPT_REFRESH_MS)
      }
      if (!PAGE_KINDS.has(event.kind) || !CHANGES.has(event.event)) return
      void client.invalidateQueries({ queryKey: taskKeys.list })
      // A training that starts by itself after preprocessing brings its run along.
      if (event.event === 'queued') {
        if (event.kind === 'train') void client.invalidateQueries({ queryKey: ['runs'] })
        return
      }
      void client.invalidateQueries({ queryKey: projectKeys.all })
      void client.invalidateQueries({ queryKey: ['runs'] })
      void client.invalidateQueries({ queryKey: loraModelKeys.all })
    },
    [client],
  )
}

export function useTaskList() {
  return useQuery({ ...taskListQuery(), refetchInterval: 15_000 })
}

/** The project's task under way, with its live step from the event stream. */
export function useProjectTask(root: string | undefined): TaskView | undefined {
  const { data: tasks } = useTaskList()
  const task = root ? projectTask(tasks, root) : undefined
  const live = useTaskStore((state) => (task ? state.tasks[task.id] : undefined))
  return useMemo(() => {
    if (!task) return undefined
    if (!live) return task
    return { ...task, step: live.step, total: live.total || task.total }
  }, [task, live])
}

export function useStartPreprocess(projectId: string): () => Promise<void> {
  const { t } = useTranslation()
  const client = useQueryClient()
  return async () => {
    try {
      await initializeProject(projectId)
      void client.invalidateQueries({ queryKey: projectKeys.all })
    } catch (error) {
      showApiError(t, t('page_models.preprocess_failed_to_start'), error)
    }
  }
}

/** Whether the backend runs compute work now; the page then waits for it to start new work.
 * A download runs beside it and does not count. */
export function useBusy(): boolean {
  const { data: tasks } = useTaskList()
  const running = useTaskStore((state) =>
    Object.values(state.tasks).some((task) => laneOf(task.kind) === 'compute'),
  )
  return running || !!tasks?.some((task) => isActiveTask(task) && laneOf(task.kind) === 'compute')
}

export function useProjects() {
  return useQuery(projectListQuery())
}

export function useLoraModels() {
  return useQuery(loraModelListQuery())
}

export function useProjectState(
  project: { id: string; root: string; count: number; initialized: boolean },
  trained: Map<string, TrainedModel>,
): ProjectState {
  const task = useProjectTask(project.root)
  return projectState(project, task, trained.get(project.id))
}
