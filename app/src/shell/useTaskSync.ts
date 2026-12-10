import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { resourceKeys } from '@/api/resources'
import { listTasks, settingsKeys } from '@/api/settings'
import { onTaskEvent } from '@/api/taskEvents'
import { applyDownloadEvent, seedFromTasks, useDownloadStore } from '@/features/start/downloadStore'
import { DOWNLOAD_KINDS } from '@/features/start/logic'
import { useBackendStore } from '@/stores/backend'
import { useTaskStore } from '@/stores/tasks'
import { eventsFromTasks } from './statusState'

const FINAL_EVENTS = new Set(['result', 'error', 'cancelled'])

/**
 * Keeps the shell's view of tasks whole: restores running tasks the store lost (a new backend or
 * a dropped event stream), follows downloads for the start page, and reloads what a finished
 * task changed.
 */
export function useTaskSync(): void {
  const queryClient = useQueryClient()

  useEffect(() => {
    const finished = new Set<string>()
    let loading = false

    const restore = async () => {
      if (loading || useBackendStore.getState().status !== 'ready') return
      loading = true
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
      applyDownloadEvent(event)
      if (!FINAL_EVENTS.has(event.event)) return
      finished.add(event.task_id)
      void queryClient.invalidateQueries({ queryKey: settingsKeys.tasks })
      void queryClient.invalidateQueries({ queryKey: settingsKeys.storage })
      if (DOWNLOAD_KINDS.has(event.kind) || event.kind === 'import_models') {
        void queryClient.invalidateQueries({ queryKey: resourceKeys.resources })
        void queryClient.invalidateQueries({ queryKey: resourceKeys.asr })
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
  }, [queryClient])

  // A download finishes one model at a time, and each changes what is installed.
  const current = useDownloadStore((state) => state.current)
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: resourceKeys.resources })
  }, [current, queryClient])
}
