import { useQuery } from '@tanstack/react-query'
import { useBackendStore } from '@/stores/backend'
import { api } from './client'
import type { Schema } from './types'

export type SettingsResponse = Schema<'SettingsResponse'>
export type SettingsPatch = Schema<'SettingsPatch'>
export type StorageList = Schema<'StorageList'>
export type StorageEntry = Schema<'StorageEntry'>
export type TaskView = Schema<'TaskView'>
export type BusyState = Schema<'BusyState'>

export const settingsKeys = {
  settings: ['settings'] as const,
  storage: ['storage'] as const,
  tasks: ['tasks', 'recent'] as const,
}

export function useSettings() {
  const ready = useBackendStore((state) => state.status === 'ready')
  return useQuery({
    queryKey: settingsKeys.settings,
    queryFn: ({ signal }) => api.get<SettingsResponse>('/v1/settings', signal),
    enabled: ready,
  })
}

export function useStorage() {
  const ready = useBackendStore((state) => state.status === 'ready')
  return useQuery({
    queryKey: settingsKeys.storage,
    queryFn: ({ signal }) => api.get<StorageList>('/v1/storage', signal),
    enabled: ready,
  })
}

/** The task records, newest first. */
export function useRecentTasks() {
  const ready = useBackendStore((state) => state.status === 'ready')
  return useQuery({
    queryKey: settingsKeys.tasks,
    queryFn: ({ signal }) => listTasks(signal),
    enabled: ready,
  })
}

export const listTasks = async (signal?: AbortSignal) =>
  (await api.get<Schema<'TaskList'>>('/v1/tasks', signal)).tasks

export const patchSettings = (changes: SettingsPatch) =>
  api.patch<SettingsResponse>('/v1/settings', changes)

export const cleanStorage = (ids: string[]) =>
  api.post<Schema<'Accepted'>>('/v1/storage/clean', { ids })

export const taskPath = (taskId: string, action: string) =>
  `/v1/tasks/${encodeURIComponent(taskId)}/${action}`

export const taskDetail = (taskId: string, signal?: AbortSignal) =>
  api.get<TaskView>(taskPath(taskId, 'detail'), signal)

export const taskLog = async (taskId: string, signal?: AbortSignal) =>
  (await api.get<Schema<'TaskLog'>>(taskPath(taskId, 'log'), signal)).text

export const retryTask = (taskId: string) =>
  api.post<Schema<'TaskStarted'>>(taskPath(taskId, 'retry'))

export const forceStopTask = (taskId: string) =>
  api.post<Schema<'Accepted'>>(taskPath(taskId, 'force-stop'))

export const busyState = () => api.get<BusyState>('/v1/tasks/busy')

/** Stops whatever runs at its next safe point; training saves first. */
export const stopCurrentTask = () => api.post<BusyState>('/v1/tasks/stop')

export const exportDiagnostics = (destination: string, includeLogs: boolean) =>
  api.post<{ path: string }>('/v1/diagnostics/export', { destination, include_logs: includeLogs })
