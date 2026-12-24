import { api } from './client'
import type { Schema } from './types'

export type GenerationSettings = Schema<'GenerationSettings'>
export type Reference = Schema<'Reference'>
export type LoraModel = Schema<'LoraModel'>
export type BatchItem = Schema<'BatchItem'>
export type ParsedItem = Schema<'ParsedItem'>
export type ParseRequest = Schema<'ParseRequest'>

/** The request a history record keeps, as the worker was given it. */
export interface RecordedRequest {
  text: string
  voice_caption?: string | null
  style_caption?: string | null
  ref_wavs?: string[] | null
  num_steps?: number
  num_candidates?: number
  seed?: number | null
  seconds?: number | null
  duration_scale?: number
  cfg_scale_text?: number
  cfg_scale_voice?: number
  cfg_scale_style?: number
  cfg_scale_tag?: number
  cfg_scale_speaker?: number
  speaker_kv_scale?: number | null
  trim_tail?: boolean
  lora_adapter?: string | null
}

export type HistoryRecord = Schema<'HistoryRecord'> & {
  request: RecordedRequest
  /** The length of each candidate, in seconds. */
  durations?: number[]
  /** `[stage, seconds]` of the generation. */
  timings?: [string, number][]
  /** The model variant used; `null` is the standard checkpoint. */
  model?: string | null
  batch?: { id: string; index: number; count: number; file_name?: string | null } | null
}

/** The id the routes take for generating without a trained or imported model. */
export const BASE_MODEL = 'default'

const loraModelParameter = (loraModelId: string) =>
  loraModelId === BASE_MODEL ? null : loraModelId

function parametersPath(loraModelId: string): string {
  const id = loraModelParameter(loraModelId)
  const query = id === null ? '' : `?lora_model_id=${encodeURIComponent(id)}`
  return `/v1/generation/parameters${query}`
}

const recordPath = (id: string) => `/v1/history/${encodeURIComponent(id)}`

export function historyAudioPath(id: string, candidate?: number): string {
  const query = candidate === undefined ? '' : `?candidate=${candidate}`
  return `${recordPath(id)}/audio${query}`
}

/** The last part of a path of either kind of separator. */
export function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

/** The route that plays a reference's copy in the data folder. */
export function referenceAudioPath(reference: Pick<Reference, 'path'>): string {
  return `/v1/generation/references/${encodeURIComponent(fileName(reference.path))}/audio`
}

export function generationBody(text: string, loraModelId: string, settings: GenerationSettings) {
  return { text, lora_model_id: loraModelParameter(loraModelId), settings }
}

export function batchBody(loraModelId: string, settings: GenerationSettings, items: BatchItem[]) {
  return {
    lora_model_id: loraModelParameter(loraModelId),
    settings,
    items: items.map(({ text, voice_caption, style_caption, file_name }) => ({
      text,
      voice_caption,
      style_caption,
      file_name,
    })),
  }
}

export const generationApi = {
  loraModels: async (signal?: AbortSignal) =>
    (await api.get<Schema<'LoraModelList'>>('/v1/lora-models', signal)).lora_models,
  parameters: (loraModelId: string, signal?: AbortSignal) =>
    api.get<GenerationSettings>(parametersPath(loraModelId), signal),
  saveParameters: (loraModelId: string, settings: GenerationSettings) =>
    api.put<GenerationSettings>(parametersPath(loraModelId), settings),
  addReference: (path: string) => api.post<Reference>('/v1/generation/references', { path }),
  generate: (body: ReturnType<typeof generationBody>) =>
    api.post<Schema<'TaskStarted'>>('/v1/generation', body),
  history: async (signal?: AbortSignal) =>
    (await api.get<{ records: HistoryRecord[] }>('/v1/history', signal)).records,
  deleteRecord: (id: string) => api.del<Schema<'Accepted'>>(recordPath(id)),
  /** Deletes several records; those that could not be deleted come back in `failed`. */
  removeRecords: (recordIds: string[]) =>
    api.post<Schema<'Removed'>>('/v1/history/remove', { record_ids: recordIds }),
  /** The file name a record's audio is saved under unless the user chooses another. */
  exportName: async (id: string, candidate: number | null) =>
    (
      await api.get<Schema<'ExportName'>>(
        `${recordPath(id)}/export-name${candidate === null ? '' : `?candidate=${candidate}`}`,
      )
    ).name,
  exportRecord: (id: string, destination: string, candidate: number | null) =>
    api.post<Schema<'Accepted'>>(`${recordPath(id)}/export`, { destination, candidate }),
  exportRecords: (recordIds: string[], folder: string) =>
    api.post<Schema<'ExportedFiles'>>('/v1/history/export', { record_ids: recordIds, folder }),
  parseBatch: (body: ParseRequest, signal?: AbortSignal) =>
    api.post<Schema<'ParseResponse'>>('/v1/batch/parse', body, signal),
  startBatch: (body: ReturnType<typeof batchBody>) =>
    api.post<Schema<'TaskStarted'>>('/v1/generation/batch', body),
}
