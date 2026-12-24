import { useQuery } from '@tanstack/react-query'
import { useBackendStore } from '@/stores/backend'
import { api } from './client'
import type { Schema } from './types'

export type ResourcesResponse = Schema<'ResourcesResponse'>
export type DownloadView = Schema<'DownloadView'>
export type EnvironmentResponse = Schema<'EnvironmentResponse'>
export type AsrResponse = Schema<'AsrResponse'>
export type InstalledBaseView = Schema<'InstalledBaseView'>

export const resourceKeys = {
  resources: ['resources'] as const,
  environment: ['environment'] as const,
  asr: ['asr'] as const,
}

/** Queries wait for the backend, which may start after the page opens. */
function useBackendReady(): boolean {
  return useBackendStore((state) => state.status === 'ready')
}

export function useResources() {
  const ready = useBackendReady()
  return useQuery({
    queryKey: resourceKeys.resources,
    queryFn: ({ signal }) => api.get<ResourcesResponse>('/v1/resources', signal),
    enabled: ready,
  })
}

export function useEnvironment() {
  const ready = useBackendReady()
  return useQuery({
    queryKey: resourceKeys.environment,
    queryFn: ({ signal }) => api.get<EnvironmentResponse>('/v1/environment', signal),
    enabled: ready,
  })
}

export function useAsr() {
  const ready = useBackendReady()
  return useQuery({
    queryKey: resourceKeys.asr,
    queryFn: ({ signal }) => api.get<AsrResponse>('/v1/asr', signal),
    enabled: ready,
  })
}

/** Looks at the graphics card again instead of reading what the backend kept. */
export const detectEnvironment = () => api.get<EnvironmentResponse>('/v1/environment?refresh=true')

export const startDownloads = (keys: string[]) =>
  api.post<Schema<'TaskStarted'>>('/v1/resources/downloads', { keys })

/** Installs the compute environment from wheel files on this computer. */
export const importPytorch = (files: string[]) =>
  api.post<Schema<'TaskStarted'>>('/v1/resources/pytorch/import', { files })

export const verifyResources = () => api.post<Schema<'TaskStarted'>>('/v1/resources/verify')

export const repairResources = () => api.post<Schema<'TaskStarted'>>('/v1/resources/repair')

/** Deletes an installed base model's files. */
export const deleteBase = (id: string) =>
  api.del<Schema<'Accepted'>>(`/v1/resources/bases/${encodeURIComponent(id)}`)

/** Deletes a transcription model, and its add-on when nothing else needs it. */
export const deleteAsrModel = (key: string) =>
  api.del<Schema<'Accepted'>>(`/v1/asr/models/${encodeURIComponent(key)}`)

/** Imports model files on this computer: a base model, or the files of a model the app
 * downloads, as a folder, an archive or one file. */
export const importModelFiles = (source: string) =>
  api.post<Schema<'TaskStarted'>>('/v1/model-packs/import', { source })
