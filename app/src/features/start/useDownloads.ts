import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { api } from '@/api/client'
import { showApiError } from '@/api/messages'
import {
  importPytorch,
  startDownloads,
  useAsr,
  useEnvironment,
  useResources,
} from '@/api/resources'
import { pickFiles } from '@/platform/files'
import { laneOf, useTaskStore } from '@/stores/tasks'
import { beginDownload, useDownloadStore } from './downloadStore'
import { COMPUTE_KEY, runningDownload, summarize } from './logic'
import { useTaskDetail } from './useTaskDetail'

/** The state of the model downloads and what can be done with them. */
export function useDownloads() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const resources = useResources()
  const environment = useEnvironment()
  const asr = useAsr()
  const tasks = useTaskStore((state) => state.tasks)
  const download = useDownloadStore()
  const running = runningDownload(tasks)
  const detail = useTaskDetail(running?.id)
  // Checking the files runs as the same kind of task but fetches nothing.
  const task = detail?.action === 'verify' ? undefined : running

  const failed = new Set(Object.keys(download.failures))
  const summary =
    resources.data &&
    summarize({
      resources: resources.data,
      asr: asr.data,
      environment: environment.data,
      downloading: task !== undefined,
      failed,
    })

  const start = async (keys: string[]) => {
    const previous = useDownloadStore.getState()
    const sizes = new Map(resources.data?.downloads.map((item) => [item.key, item.missing_size]))
    // Recorded first: the task may report before the request returns.
    beginDownload(Object.fromEntries(keys.map((key) => [key, sizes.get(key) ?? 0])))
    try {
      await startDownloads(keys)
    } catch (error) {
      useDownloadStore.setState(previous)
      showApiError(t, t('page_start.download_failed_title'), error)
      void queryClient.invalidateQueries()
    }
  }

  /** Installs the compute environment from the wheel files the user picks. */
  const importCompute = async () => {
    const files = await pickFiles({
      multiple: true,
      filters: [{ name: t('pytorch.import_filter'), extensions: ['whl'] }],
    })
    if (!files || files.length === 0) return
    const previous = useDownloadStore.getState()
    beginDownload({ [COMPUTE_KEY]: 0 })
    try {
      await importPytorch(files)
    } catch (error) {
      useDownloadStore.setState(previous)
      showApiError(t, t('pytorch.import_failed_title'), error)
      void queryClient.invalidateQueries()
    }
  }

  const pause = async () => {
    const downloading = Object.values(tasks).find((task) => laneOf(task.kind) === 'download')
    if (!downloading) return
    try {
      await api.cancelTask(downloading.id)
    } catch (error) {
      showApiError(t, t('app_shell.toast_stop_failed'), error)
    }
  }

  return {
    resources,
    environment,
    asr,
    task,
    rate: task ? (detail?.rate ?? null) : null,
    /** Another download, import or export keeps a new one from starting; compute work does not. */
    busy: Object.values(tasks).some((task) => laneOf(task.kind) === 'download'),
    current: download.current,
    requested: download.requested,
    failures: download.failures,
    paused: download.paused,
    failed,
    summary,
    start,
    importCompute,
    pause,
  }
}

export type Downloads = ReturnType<typeof useDownloads>
