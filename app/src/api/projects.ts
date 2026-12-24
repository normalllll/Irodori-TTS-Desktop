import { queryOptions } from '@tanstack/react-query'
import { api } from './client'
import type { Message } from './messages'
import type { Schema } from './types'

export type ProjectSummary = Schema<'ProjectSummary'>
export type Material = Schema<'Material'>
export type MaterialIssue = Schema<'Issue'>
export type TaskView = Schema<'TaskView'>
export type UnavailableProject = Schema<'UnavailableProject'>
export type UnlistedProject = Schema<'UnlistedProject'>

/** How the last preprocessing that did not finish ended; the backend keeps it in the project. */
export interface LastAttempt {
  status: 'failed' | 'stopped'
  error?: Message | null
  /** `check`, `encode` or `write`. */
  phase?: string | null
  /** The recording it failed on. */
  item?: string | null
  /** Recordings the check refused: ids, or `{id, reason}`. */
  items?: (string | { id: string; reason?: Message })[]
  created?: string
}

/** The training data the recordings were last preprocessed into. */
export interface Initialization {
  id?: string
  status?: string
  count?: number
  created?: string
  error?: Message | null
}

export type Project = Schema<'Project'> & {
  initialization?: Initialization | null
  last_attempt?: LastAttempt | null
}

const project = (id: string) => `/v1/projects/${encodeURIComponent(id)}`
const material = (projectId: string, id: string) =>
  `${project(projectId)}/materials/${encodeURIComponent(id)}`

export const projectKeys = {
  all: ['projects'] as const,
  list: () => ['projects', 'list'] as const,
  detail: (id: string) => ['projects', 'detail', id] as const,
  issues: (id: string) => ['projects', 'issues', id] as const,
}

const projectListOptions = queryOptions({
  queryKey: projectKeys.list(),
  queryFn: ({ signal }) => api.get<Schema<'ProjectList'>>('/v1/projects', signal),
})

export const projectListQuery = () =>
  queryOptions({ ...projectListOptions, select: (data) => data.projects })

/** Listed projects that cannot be opened, and projects in the project folder nobody listed. */
export const projectNoticesQuery = () =>
  queryOptions({
    ...projectListOptions,
    select: ({ unavailable, unlisted }) => ({ unavailable, unlisted }),
  })

export const projectQuery = (id: string) =>
  queryOptions({
    queryKey: projectKeys.detail(id),
    queryFn: ({ signal }) => api.get<Project>(project(id), signal),
  })

export const materialIssuesQuery = (id: string) =>
  queryOptions({
    queryKey: projectKeys.issues(id),
    queryFn: ({ signal }) => api.get<Schema<'IssueList'>>(`${project(id)}/material-issues`, signal),
    select: (data) => data.issues,
  })

/** Identifies the audio of every recording: the outlines are read again when it changes. */
export function peaksSignature(materials: readonly Pick<Material, 'id' | 'sha256'>[]): string {
  // FNV-1a over the ids and content hashes keeps the query key short.
  let hash = 0x811c9dc5
  for (const { id, sha256 } of materials) {
    const text = `${id}:${sha256 ?? ''};`
    for (let i = 0; i < text.length; i += 1) {
      hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
    }
  }
  return `${materials.length}-${(hash >>> 0).toString(16)}`
}

/** The waveform outline of every recording, by id, as the largest absolute value of each
 * (min, max) pair the backend sends, from 0 to 1. */
export const projectPeaksQuery = (id: string, signature: string) =>
  queryOptions({
    queryKey: ['peaks', id, signature] as const,
    queryFn: ({ signal }) => api.get<Schema<'Peaks'>>(`${project(id)}/peaks`, signal),
    select: (data) => decodePeakSet(data.peaks),
    // The key changes with the audio; a request that failed is tried again a while later.
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchInterval: (query) => (query.state.status === 'error' ? 10_000 : false),
  })

/** Outlines by id; a recording whose audio could not be read (an empty outline) has none. */
export function decodePeakSet(peaks: Record<string, string>): Map<string, Float32Array> {
  return new Map(
    Object.entries(peaks)
      .filter(([, value]) => value)
      .map(([key, value]) => [key, decodePeaks(value)]),
  )
}

/** Interleaved (min, max) signed bytes in base64 → one magnitude per pair. */
export function decodePeaks(encoded: string): Float32Array {
  const bytes = atob(encoded)
  const values = new Float32Array(bytes.length >> 1)
  for (let i = 0; i < values.length; i += 1) {
    const low = (bytes.charCodeAt(2 * i) << 24) >> 24
    const high = (bytes.charCodeAt(2 * i + 1) << 24) >> 24
    values[i] = Math.max(Math.abs(low), Math.abs(high)) / 127
  }
  return values
}

/** The route a recording's audio is played from. */
export const materialAudioPath = (projectId: string, materialId: string) =>
  `${material(projectId, materialId)}/audio`

export const createProject = (name: string) =>
  api.post<Project>('/v1/projects', { name } satisfies Schema<'CreateProject'>)

export const renameProject = (id: string, name: string) =>
  api.patch<Project>(project(id), { name } satisfies Schema<'RenameProject'>)

/** Takes the project off the list; with `files`, its folder is deleted too. */
export const deleteProject = (id: string, files: boolean) =>
  api.del<Schema<'Accepted'>>(`${project(id)}?files=${files}`)

export const exportProject = (id: string, destination: string) =>
  api.post<Schema<'Accepted'>>(`${project(id)}/export`, { destination })

export const importProjectPackage = (archive: string) =>
  api.post<Project>('/v1/projects/import', { archive } satisfies Schema<'ImportProject'>)

export const openProjectFolder = (folder: string) =>
  api.post<Schema<'ProjectList'>>('/v1/projects/open', { folder } satisfies Schema<'AddProjects'>)

/** Points the list at the folder a project was moved to, which must hold the same project.
 * Where only the names can tell and they differ, the user must have confirmed it. */
export const relocateProject = (location: string, folder: string, confirmed = false) =>
  api.post<Project>('/v1/projects/unavailable/relocate', {
    location,
    folder,
    confirmed,
  } satisfies Schema<'RelocateProject'>)

/** Takes a project that cannot be opened off the list; nothing on disk is touched. */
export const removeUnavailable = (location: string) =>
  api.post<Schema<'Accepted'>>('/v1/projects/unavailable/remove', { location })

/** Leaves these projects unlisted and does not mention them again. */
export const ignoreUnlisted = (ids: string[]) =>
  api.post<Schema<'Accepted'>>('/v1/projects/unlisted/ignore', { ids })

/** With `split`, recordings longer than a clip are cut afterwards in a transcription task,
 * whose id the answer carries; their text is divided among the clips. */
export const importRecordings = (
  id: string,
  folder: string,
  {
    csv,
    split = false,
    download = false,
    removeEdited = [],
  }: {
    csv?: string | null
    split?: boolean
    download?: boolean
    removeEdited?: readonly string[]
  } = {},
) =>
  api.post<Schema<'ImportResult'>>(`${project(id)}/materials/import`, {
    folder,
    csv: csv ?? null,
    split,
    download,
    remove_edited: [...removeEdited],
  } satisfies Schema<'ImportRecordings'>)

export const editRecording = (projectId: string, id: string, edit: Schema<'EditRecording'>) =>
  api.patch<Material>(material(projectId, id), edit)

export const removeRecordings = (id: string, ids: string[]) =>
  api.post<Schema<'Count'>>(`${project(id)}/materials/remove`, { ids })

/** Trains on these recordings or leaves them out; one with a problem stays out. */
export const includeRecordings = (id: string, ids: string[], included: boolean) =>
  api.post<Schema<'Count'>>(`${project(id)}/materials/included`, { ids, included })

/** Marks the recordings as checked by a person. */
export const reviewRecordings = (id: string, ids: string[]) =>
  api.post<Schema<'Count'>>(`${project(id)}/materials/reviewed`, { ids })

/** Takes what the check model heard as the text of these recordings. */
export const adoptCheckTexts = (id: string, ids: string[]) =>
  api.post<Schema<'Count'>>(`${project(id)}/materials/adopt-check`, { ids })

export const setVoiceCaptions = (id: string, captions: string[]) =>
  api.put<Schema<'VoiceCaptions'>>(`${project(id)}/voice-captions`, { captions })

/** Transcribes a folder into new recordings, or the given recordings again, with the saved
 * models as far as they are installed. `download` allows fetching what is missing first, and
 * `replaceEdited` replacing transcripts a person wrote or checked. `removeEdited` names the
 * recordings with such transcripts that importing the folder with other cuts may remove. */
export const transcribe = (
  id: string,
  request: {
    folder?: string
    materials?: string[]
    split?: boolean
    download?: boolean
    replaceEdited?: boolean
    removeEdited?: readonly string[]
  },
) =>
  api.post<Schema<'TaskStarted'>>(`${project(id)}/transcribe`, {
    folder: request.folder ?? null,
    materials: request.materials ?? null,
    split: request.split ?? false,
    download: request.download ?? false,
    replace_edited: request.replaceEdited ?? false,
    remove_edited: [...(request.removeEdited ?? [])],
  } satisfies Schema<'TranscribeRequest'>)

/** Preprocesses the included recordings; with `train`, the run is created and trained after. */
export const initializeProject = (id: string, train?: Schema<'TrainAfter'>) =>
  api.post<Schema<'TaskStarted'>>(`${project(id)}/initialize`, {
    train: train ?? null,
  } satisfies Schema<'InitializeRequest'>)

export const transcriptTemplate = () => api.blob('/v1/transcript-template')

export const taskKeys = {
  list: ['tasks', 'list'] as const,
  detail: (id: string) => ['tasks', 'detail', id] as const,
  log: (id: string) => ['tasks', 'log', id] as const,
}

export const taskListQuery = () =>
  queryOptions({
    queryKey: taskKeys.list,
    queryFn: ({ signal }) => api.get<Schema<'TaskList'>>('/v1/tasks?limit=50', signal),
    select: (data) => data.tasks,
  })

export const taskLogQuery = (id: string) =>
  queryOptions({
    queryKey: taskKeys.log(id),
    queryFn: ({ signal }) =>
      api.get<Schema<'TaskLog'>>(`/v1/tasks/${encodeURIComponent(id)}/log?tail=100000`, signal),
    select: (data) => data.text,
  })

export const forceStopTask = (id: string) =>
  api.post<Schema<'Accepted'>>(`/v1/tasks/${encodeURIComponent(id)}/force-stop`)
