import { queryOptions } from '@tanstack/react-query'
import { api } from './client'
import type { Message } from './messages'
import type { Schema } from './types'

/** The training settings a run keeps (`config.train`); only the fields the page reads. */
export interface TrainValues {
  max_steps?: number
  learning_rate?: number
  batch_size?: number
  gradient_accumulation_steps?: number
  lora_r?: number
  lora_alpha?: number
  gradient_checkpointing?: boolean | null
  length_bucket_enabled?: boolean
  save_every?: number
  valid_every?: number
  warmup_steps?: number
  seed?: number
  precision?: string
  [key: string]: unknown
}

export type Run = Schema<'Run'> & {
  config?: { train?: TrainValues }
  base?: { name?: string | null } | null
  error?: Message | null
  resume_blocked?: Message | null
}

export type Checkpoint = Schema<'Checkpoint'>
export type Series = Schema<'SeriesResponse'>

const runs = (projectId: string) => `/v1/projects/${encodeURIComponent(projectId)}/runs`
const run = (projectId: string, runId: string) => `${runs(projectId)}/${encodeURIComponent(runId)}`

export const runKeys = {
  all: (projectId: string) => ['runs', projectId] as const,
  list: (projectId: string) => ['runs', projectId, 'list'] as const,
  series: (projectId: string, runId: string) => ['runs', projectId, runId, 'series'] as const,
  checkpoints: (projectId: string, runId: string) =>
    ['runs', projectId, runId, 'checkpoints'] as const,
}

export const runListQuery = (projectId: string) =>
  queryOptions({
    queryKey: runKeys.list(projectId),
    queryFn: ({ signal }) => api.get<{ runs: Run[] }>(runs(projectId), signal),
    select: (data) => data.runs,
  })

export const seriesQuery = (projectId: string, runId: string) =>
  queryOptions({
    queryKey: runKeys.series(projectId, runId),
    queryFn: ({ signal }) => api.get<Series>(`${run(projectId, runId)}/series`, signal),
  })

export const checkpointsQuery = (projectId: string, runId: string) =>
  queryOptions({
    queryKey: runKeys.checkpoints(projectId, runId),
    queryFn: ({ signal }) =>
      api.get<Schema<'CheckpointList'>>(`${run(projectId, runId)}/checkpoints`, signal),
  })

/** A run's file as the player route serves it; `absolute` must lie in the run's folder. */
export function runFilePath(
  projectId: string,
  item: Pick<Run, 'id' | 'run_root'>,
  absolute: string,
) {
  const root = item.run_root.replace(/[\\/]+$/, '')
  const relative = absolute.startsWith(root) ? absolute.slice(root.length) : absolute
  const parts = relative
    .split(/[\\/]+/)
    .filter(Boolean)
    .map(encodeURIComponent)
  return `${run(projectId, item.id)}/files/${parts.join('/')}`
}

/** Asks for a recommended plan; the task's result carries `values`. */
export const recommend = (projectId: string, settings: TrainValues, base?: string | null) =>
  api.post<Schema<'TaskStarted'>>(`/v1/projects/${encodeURIComponent(projectId)}/recommend`, {
    settings,
    base: base ?? null,
  } satisfies Schema<'RecommendRequest'>)

export const createRun = (projectId: string, body: Schema<'CreateRun'>) =>
  api.post<{ run: Run; task_id?: string | null }>(runs(projectId), body)

export const resumeRun = (projectId: string, runId: string) =>
  api.post<Schema<'TaskStarted'>>(`${run(projectId, runId)}/resume`)

/** Saves a checkpoint, then stops the run's training. */
export const stopRun = (projectId: string, runId: string) =>
  api.post<Schema<'Accepted'>>(`${run(projectId, runId)}/stop`)

export const deleteRun = (projectId: string, runId: string) =>
  api.del<Schema<'Accepted'>>(run(projectId, runId))

export const sampleCheckpoint = (projectId: string, runId: string, checkpoint?: string) =>
  api.post<Schema<'TaskStarted'>>(`${run(projectId, runId)}/sample`, {
    checkpoint: checkpoint ?? null,
  } satisfies Schema<'SampleRequest'>)

/** Copies a checkpoint into a model of its own. */
export const registerCheckpoint = (
  projectId: string,
  runId: string,
  checkpoint: string,
  name: string,
) =>
  api.post<Schema<'RegisteredLoraModel'>>(`${run(projectId, runId)}/register`, {
    checkpoint,
    name,
  } satisfies Schema<'RegisterRequest'>)
