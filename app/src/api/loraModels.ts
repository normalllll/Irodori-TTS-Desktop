import { queryOptions } from '@tanstack/react-query'
import { api } from './client'
import type { Schema } from './types'

export type LoraModel = Schema<'LoraModel'> & {
  /** Imported models: what the package says about the training. */
  project_name?: string | null
  parameters?: Record<string, unknown> | null
  preview_text?: string | null
}

export type ImportCandidate = Schema<'Candidate'>

const loraModel = (id: string) => `/v1/lora-models/${encodeURIComponent(id)}`

export const loraModelKeys = {
  all: ['lora_models'] as const,
}

export const loraModelListQuery = () =>
  queryOptions({
    queryKey: loraModelKeys.all,
    queryFn: ({ signal }) => api.get<{ lora_models: LoraModel[] }>('/v1/lora-models', signal),
    select: (data) => data.lora_models,
  })

export const loraModelPreviewPath = (id: string) => `${loraModel(id)}/preview`

export const renameLoraModel = (id: string, name: string) =>
  api.patch<LoraModel>(loraModel(id), { name } satisfies Schema<'RenameLoraModel'>)

/** Deletes an imported model's files. */
export const deleteLoraModel = (id: string) => api.del<Schema<'Accepted'>>(loraModel(id))

/** Writes the model as a package to `destination`. */
export const exportLoraModel = (id: string, destination: string) =>
  api.post<Schema<'Accepted'>>(`${loraModel(id)}/export`, { destination })

export const sampleLoraModel = (id: string) =>
  api.post<Schema<'TaskStarted'>>(`${loraModel(id)}/sample`)

/** The models a package or folder holds, and why any cannot be used here. */
export const importCandidates = (source: string) =>
  api.post<Schema<'CandidateList'>>('/v1/lora-models/import/candidates', { source })

export const importLoraModel = (source: string, folder?: string | null) =>
  api.post<LoraModel>('/v1/lora-models/import', { source, folder: folder ?? null })
