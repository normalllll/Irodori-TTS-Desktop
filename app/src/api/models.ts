import { queryOptions } from '@tanstack/react-query'
import { api } from './client'
import type { Schema } from './types'

export type Voice = Schema<'Voice'> & {
  /** Imported models: what the package says about the training. */
  project_name?: string | null
  parameters?: Record<string, unknown> | null
  preview_text?: string | null
}

export type ImportCandidate = Schema<'Candidate'>

const voice = (id: string) => `/v1/models/${encodeURIComponent(id)}`

export const voiceKeys = {
  all: ['voices'] as const,
}

export const voiceListQuery = () =>
  queryOptions({
    queryKey: voiceKeys.all,
    queryFn: ({ signal }) => api.get<{ voices: Voice[] }>('/v1/models', signal),
    select: (data) => data.voices,
  })

export const voicePreviewPath = (id: string) => `${voice(id)}/preview`

export const renameVoice = (id: string, name: string) =>
  api.patch<Voice>(voice(id), { name } satisfies Schema<'RenameVoice'>)

/** Deletes an imported model's files. */
export const deleteVoice = (id: string) => api.del<Schema<'Accepted'>>(voice(id))

/** Writes the model as a package to `destination`. */
export const exportVoice = (id: string, destination: string) =>
  api.post<Schema<'Accepted'>>(`${voice(id)}/export`, { destination })

export const sampleVoice = (id: string) => api.post<Schema<'TaskStarted'>>(`${voice(id)}/sample`)

/** The models a package or folder holds, and why any cannot be used here. */
export const importCandidates = (source: string) =>
  api.post<Schema<'CandidateList'>>('/v1/models/import/candidates', { source })

export const importVoice = (source: string, folder?: string | null) =>
  api.post<Voice>('/v1/models/import', { source, folder: folder ?? null })
