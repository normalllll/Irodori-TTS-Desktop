import { useQueryClient, type QueryKey } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { computeKey, computeStateOf } from '@/api/compute'
import { loraModelKeys } from '@/api/loraModels'
import { resourceKeys } from '@/api/resources'
import { listTasks, settingsKeys } from '@/api/settings'
import type { TaskEvent } from '@/api/types'
import { showNotice } from '@/components/ui/toasts'
import { onTaskEvent } from '@/api/taskEvents'
import { KEYS as generationKeys } from '@/features/generate/queries'
import { applyDownloadEvent, seedFromTasks, useDownloadStore } from '@/features/start/downloadStore'
import { DOWNLOAD_KINDS } from '@/features/start/logic'
import {
  keepResult,
  skippedSummary,
  transcriptionResult,
  transcriptionSummary,
} from '@/features/models/transcription'
import { useBackendStore } from '@/stores/backend'
import { useTaskStore } from '@/stores/tasks'
import { eventsFromTasks } from './statusState'

const FINAL_EVENTS = new Set(['result', 'error', 'cancelled'])

/** What depends on the installed models: LoRA models and runs cannot be used without their base. */
const MODEL_FILES: QueryKey[] = [
  resourceKeys.resources,
  resourceKeys.asr,
  loraModelKeys.all,
  generationKeys.loraModels,
  ['runs'],
]

const count = (value: unknown) => (Array.isArray(value) ? value.length : 0)

/** What an import of model files brought in; an import that found nothing ends with an error. */
export function importSummary(t: TFunction, event: TaskEvent): string {
  const result = (event.result ?? {}) as Record<string, unknown>
  if (typeof result.base === 'string')
    return t('page_start.import_done_base', { name: result.base })
  const parts = [
    count(result.imported) > 0
      ? t('page_start.import_done_files', { count: count(result.imported) })
      : t('page_start.import_done_present'),
  ]
  if (count(result.rejected) > 0) {
    parts.push(t('page_start.import_done_rejected', { count: count(result.rejected) }))
  }
  return parts.join(' ')
}

/**
 * Keeps the shell's view of tasks whole: restores running tasks the store lost (a new backend or
 * a dropped event stream), follows downloads for the start page, and reloads what a finished
 * task changed.
 */
export function useTaskSync(): void {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  useEffect(() => {
    const finished = new Set<string>()
    let loading = false

    const restore = async () => {
      if (loading || useBackendStore.getState().status !== 'ready') return
      loading = true
      // Whether a model is loaded may have changed while no event arrived.
      void queryClient.invalidateQueries({ queryKey: computeKey })
      try {
        const tasks = await listTasks()
        useDownloadStore.setState((state) => seedFromTasks(state, tasks))
        const known = new Set([...finished, ...Object.keys(useTaskStore.getState().tasks)])
        for (const event of eventsFromTasks(tasks, known)) useTaskStore.getState().apply(event)
      } catch {
        // The next event or reconnect tries again.
      } finally {
        loading = false
      }
    }

    const stopEvents = onTaskEvent((event) => {
      const compute = computeStateOf(event)
      if (compute) {
        queryClient.setQueryData(computeKey, compute)
        return
      }
      applyDownloadEvent(event)
      if (!FINAL_EVENTS.has(event.event)) return
      finished.add(event.task_id)
      void queryClient.invalidateQueries({ queryKey: settingsKeys.tasks })
      void queryClient.invalidateQueries({ queryKey: settingsKeys.storage })
      if (DOWNLOAD_KINDS.has(event.kind) || event.kind === 'import_models') {
        for (const queryKey of MODEL_FILES) void queryClient.invalidateQueries({ queryKey })
      }
      if (event.kind === 'import_models' && event.event === 'result') {
        showNotice(t('page_start.import_done_title'), importSummary(t, event))
      }
      const transcribed = transcriptionResult(event)
      // The project's own page keeps the result in view; anywhere else a notice tells of it.
      if (transcribed && !keepResult(transcribed)) {
        showNotice(
          t('page_models.result_title'),
          [transcriptionSummary(t, transcribed), skippedSummary(t, transcribed)]
            .filter(Boolean)
            .join(' '),
        )
      }
    })
    // The link to the backend empties the store when it reconnects.
    const stopStore = useTaskStore.subscribe((state, previous) => {
      if (state.tasks !== previous.tasks && Object.keys(state.tasks).length === 0) void restore()
    })
    const stopBackend = useBackendStore.subscribe((state, previous) => {
      if (state.status === 'ready' && previous.status !== 'ready') void restore()
    })
    void restore()

    return () => {
      stopEvents()
      stopStore()
      stopBackend()
    }
  }, [queryClient, t])

  // A download finishes one model at a time, and each changes what is installed.
  const current = useDownloadStore((state) => state.current)
  useEffect(() => {
    for (const queryKey of MODEL_FILES) void queryClient.invalidateQueries({ queryKey })
  }, [current, queryClient])
}
