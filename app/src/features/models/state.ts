import { isMessageKey } from '@/api/messages'
import type { LoraModel } from '@/api/loraModels'
import type { TaskEvent } from '@/api/types'
import type { Material, MaterialIssue, Project, ProjectSummary, TaskView } from '@/api/projects'
import type { Run, TrainValues } from '@/api/training'

/** Colours of the status dots and texts; fixed meanings across the page. */
export type Tone = 'ok' | 'accent' | 'warn' | 'danger' | 'neutral' | 'pink'

// Status line of a project in the model list.

export type ProjectState =
  | { kind: 'training'; percent: number }
  | { kind: 'preprocessing' }
  | { kind: 'transcribing' }
  /** Fetching the models a transcription needs. */
  | { kind: 'downloading' }
  | { kind: 'trained'; step: number }
  | { kind: 'unusable'; problem: LoraModelProblem }
  | { kind: 'ready'; count: number }
  | { kind: 'untrained'; count: number }
  | { kind: 'empty' }

/** Why no installed base model runs a LoRA model: it was trained before its base model was
 * recorded, or on a base model that is not installed. */
export type LoraModelProblem = 'older' | 'base_missing'

export function loraModelProblem(
  loraModel: Pick<LoraModel, 'base_id' | 'base_problem'>,
): LoraModelProblem | undefined {
  const reason = loraModel.base_problem
  if (loraModel.base_id || !reason) return undefined
  return isMessageKey(reason) && reason.key === 'base_models.base_not_recorded'
    ? 'older'
    : 'base_missing'
}

export const LORA_MODEL_PROBLEM_TEXT: Record<LoraModelProblem, string> = {
  older: 'page_models.state_older_model',
  base_missing: 'page_models.state_base_missing',
}

/** What a project has trained: the latest step of the models that can be used, or, when none
 * can, of all of them with why not. */
export interface TrainedModel {
  step: number
  problem?: LoraModelProblem
}

export function trainedModels(
  loraModels: readonly LoraModel[] | undefined,
): Map<string, TrainedModel> {
  const result = new Map<string, TrainedModel>()
  for (const loraModel of loraModels ?? []) {
    if (loraModel.source !== 'trained' || !loraModel.project_id) continue
    const next = { step: loraModel.step ?? 0, problem: loraModelProblem(loraModel) }
    const known = result.get(loraModel.project_id)
    const better =
      !known ||
      (!next.problem && !!known.problem) ||
      (!next.problem === !known.problem && next.step > known.step)
    if (better) result.set(loraModel.project_id, next)
  }
  return result
}

const ACTIVE = new Set(['queued', 'preparing', 'running', 'saving', 'stop_requested'])

/** A completed task counts too while the training that follows it is about to start. */
export function isActiveTask(task: Pick<TaskView, 'status' | 'continuing'>): boolean {
  return ACTIVE.has(task.status) || !!task.continuing
}

/** The task of a project that is under way, if any. */
export function projectTask(
  tasks: readonly TaskView[] | undefined,
  root: string,
): TaskView | undefined {
  const same = (path: string | null | undefined) =>
    !!path &&
    path.replace(/[\\/]+$/, '').toLowerCase() === root.replace(/[\\/]+$/, '').toLowerCase()
  return tasks?.find((task) => isActiveTask(task) && same(task.project))
}

/** Tasks a project waits for while its transcription models are fetched. */
const DOWNLOADS: ReadonlySet<string> = new Set(['addon', 'models'])

export const isDownload = (task: Pick<TaskView, 'kind'> | undefined): boolean =>
  !!task && DOWNLOADS.has(task.kind)

export function projectState(
  project: Pick<ProjectSummary, 'count' | 'initialized'>,
  task: Pick<TaskView, 'kind' | 'step' | 'total'> | undefined,
  trained: TrainedModel | undefined,
): ProjectState {
  if (task?.kind === 'train') {
    return {
      kind: 'training',
      percent: task.total ? Math.min(100, Math.floor((task.step / task.total) * 100)) : 0,
    }
  }
  if (task?.kind === 'initialize') return { kind: 'preprocessing' }
  if (task?.kind === 'transcribe') return { kind: 'transcribing' }
  if (task && DOWNLOADS.has(task.kind)) return { kind: 'downloading' }
  if (trained?.problem) return { kind: 'unusable', problem: trained.problem }
  if (trained) return { kind: 'trained', step: trained.step }
  if (project.count === 0) return { kind: 'empty' }
  if (project.initialized) return { kind: 'ready', count: project.count }
  return { kind: 'untrained', count: project.count }
}

export const PROJECT_STATE_TONE: Record<ProjectState['kind'], Tone> = {
  training: 'pink',
  preprocessing: 'accent',
  transcribing: 'accent',
  downloading: 'accent',
  trained: 'ok',
  unusable: 'warn',
  ready: 'accent',
  untrained: 'neutral',
  empty: 'neutral',
}

// Recordings.

export type RecordingStatus = 'ok' | 'review' | 'language' | 'problem' | 'transcribing'

type StatusFields = Pick<Material, 'error' | 'needs_review'> &
  Partial<Pick<Material, 'transcribing' | 'not_japanese'>>

export function recordingStatus(material: StatusFields): RecordingStatus {
  if (material.transcribing) return 'transcribing'
  if (material.error) return 'problem'
  // The speech model only speaks Japanese; this matters more than a disagreeing transcript.
  if (material.not_japanese) return 'language'
  if (material.needs_review) return 'review'
  return 'ok'
}

export const RECORDING_TONE: Record<RecordingStatus, Tone> = {
  ok: 'ok',
  review: 'warn',
  language: 'warn',
  problem: 'danger',
  transcribing: 'neutral',
}

/** Recordings the review filter shows: those that need review or have a problem. A recording
 * still being transcribed is not yet either. */
export function needsAttention(material: StatusFields): boolean {
  const status = recordingStatus(material)
  return status === 'review' || status === 'language' || status === 'problem'
}

export function filterRecordings(
  materials: readonly Material[],
  query: string,
  attentionOnly: boolean,
): Material[] {
  const needle = query.trim().toLowerCase()
  return materials.filter(
    (item) =>
      (!attentionOnly || needsAttention(item)) &&
      (!needle ||
        item.text.toLowerCase().includes(needle) ||
        item.file_name.toLowerCase().includes(needle)),
  )
}

/** Style captions as saved: trimmed, without empty or repeated entries. */
export function cleanCaptions(captions: readonly string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const caption of captions) {
    const text = caption.trim()
    if (text && !seen.has(text)) {
      seen.add(text)
      result.push(text)
    }
  }
  return result
}

/** The fields of a recording the detail panel edits. */
export type RecordingDraft = Pick<Material, 'text' | 'style_captions' | 'included'>

export const draftOf = ({ text, style_captions, included }: RecordingDraft): RecordingDraft => ({
  text,
  style_captions,
  included,
})

/** A text as saving stores it; the editor also writes every line ending as `\n`. */
const storedText = (text: string) => text.replace(/\r\n?/g, '\n').trim()

/** Whether saving either would store the same recording. */
export function sameDraft(a: RecordingDraft, b: RecordingDraft): boolean {
  const captions = cleanCaptions(a.style_captions.map(storedText))
  const others = cleanCaptions(b.style_captions.map(storedText))
  return (
    a.included === b.included &&
    storedText(a.text) === storedText(b.text) &&
    captions.length === others.length &&
    captions.every((caption, index) => caption === others[index])
  )
}

const AUDIO = /\.(wav|flac|ogg|mp3|m4a|opus)$/i

export type DropPlan =
  | { kind: 'ignore' }
  | { kind: 'not_a_folder' }
  | { kind: 'import'; folders: string[]; csv: string | undefined }

/** What dropping `paths` on the recordings does. `busy`: a task holds this project.
 * `waiting`: the backend runs some task, so no transcription can start; a folder dropped
 * with a CSV needs none. */
export function planDrop(
  paths: readonly string[],
  { busy, waiting }: { busy: boolean; waiting: boolean },
): DropPlan {
  const csv = paths.find((path) => /\.csv$/i.test(path))
  const folders = paths.filter((path) => !/\.[a-z0-9]{2,5}$/i.test(path))
  if (folders.length === 0 && paths.some((path) => AUDIO.test(path))) {
    return { kind: 'not_a_folder' }
  }
  if (busy || (waiting && !csv)) return { kind: 'ignore' }
  return { kind: 'import', folders, csv }
}

// Preprocessing.

export const PREPROCESS_PHASES = ['check', 'encode', 'write'] as const
export type PreprocessPhase = (typeof PREPROCESS_PHASES)[number]
export type StepState = 'done' | 'active' | 'failed' | 'pending'

/** Where a preprocessing task stands, from its events. */
export interface PreprocessProgress {
  phase?: PreprocessPhase
  step?: number
  total?: number
  /** The file being encoded. */
  item?: string
  /** `completed`, `failed` or `stopped` once it ended. */
  outcome?: 'completed' | 'failed' | 'stopped'
}

function isPhase(value: unknown): value is PreprocessPhase {
  return PREPROCESS_PHASES.includes(value as PreprocessPhase)
}

export function reducePreprocess(state: PreprocessProgress, event: TaskEvent): PreprocessProgress {
  const next = { ...state }
  if (isPhase(event.phase)) next.phase = event.phase
  if (event.event === 'progress') {
    if (typeof event.step === 'number') next.step = event.step
    if (typeof event.total === 'number') next.total = event.total
    if (typeof event.item === 'string') next.item = event.item
  }
  if (event.event === 'result') {
    // A preprocessing that trains afterwards reports the run it started.
    const status = (event.result as { status?: unknown } | null)?.status
    next.outcome = status === 'stopped' ? 'stopped' : 'completed'
  }
  if (event.event === 'error') next.outcome = 'failed'
  if (event.event === 'cancelled') next.outcome = 'stopped'
  return next
}

/** The three steps: those before the current phase are done; a failure marks its phase. */
export function preprocessSteps(
  phase: PreprocessPhase | null | undefined,
  outcome: 'running' | 'completed' | 'failed' | 'stopped' | 'idle',
): StepState[] {
  if (outcome === 'completed') return PREPROCESS_PHASES.map(() => 'done')
  if (outcome === 'idle' || !phase) {
    return PREPROCESS_PHASES.map((_, index) =>
      outcome === 'running' && index === 0 ? 'active' : 'pending',
    )
  }
  const current = PREPROCESS_PHASES.indexOf(phase)
  return PREPROCESS_PHASES.map((_, index) => {
    if (index < current) return 'done'
    if (index > current) return 'pending'
    if (outcome === 'running') return 'active'
    return outcome === 'failed' ? 'failed' : 'pending'
  })
}

export type PreprocessHead =
  'running' | 'done' | 'failed' | 'stopped' | 'problems' | 'nothing' | 'changed' | 'pending'

export function preprocessHead(
  project: Pick<Project, 'initialized' | 'initialization' | 'last_attempt' | 'materials'>,
  running: boolean,
  issues: readonly MaterialIssue[] | undefined,
): PreprocessHead {
  if (running) return 'running'
  if (project.initialized) return 'done'
  if (issues?.length) return 'problems'
  if (!project.materials.some((item) => item.included)) return 'nothing'
  const attempt = project.last_attempt
  if (attempt?.status === 'failed') return 'failed'
  if (attempt?.status === 'stopped') return 'stopped'
  if (project.initialization?.status === 'completed') return 'changed'
  return 'pending'
}

// Training.

export type RunTone = Tone

/** Run statuses of the backend: preparing, running, saving, completed, stopped, interrupted,
 * failed. */
export function runTone(run: Pick<Run, 'status' | 'training'>): RunTone {
  if (run.training) return 'accent'
  switch (run.status) {
    case 'completed':
      return 'ok'
    case 'failed':
      return 'danger'
    case 'stopped':
    case 'interrupted':
      return 'warn'
    case 'preparing':
    case 'running':
    case 'saving':
      return 'accent'
    default:
      return 'neutral'
  }
}

export type RunPhase = 'training' | 'completed' | 'stopped' | 'failed' | 'preparing'

export function runPhase(run: Pick<Run, 'status' | 'training'>): RunPhase {
  if (run.training) return 'training'
  if (run.status === 'completed') return 'completed'
  if (run.status === 'failed') return 'failed'
  if (run.status === 'preparing') return 'preparing'
  return 'stopped'
}

/** Loss by step: the recorded series with live points after it; a later value for a step
 * replaces the earlier one. */
export function mergeLoss(
  recorded: readonly (readonly [number, number])[],
  live: readonly (readonly [number, number])[],
): [number, number][] {
  const bySteps = new Map<number, number>()
  for (const [step, loss] of recorded) bySteps.set(step, loss)
  for (const [step, loss] of live) {
    if (Number.isFinite(step) && Number.isFinite(loss)) bySteps.set(step, loss)
  }
  return [...bySteps.entries()].sort((a, b) => a[0] - b[0])
}

/** An exponential moving average, the curve drawn over the raw loss. */
export function smoothLoss(points: readonly (readonly [number, number])[], weight = 0.7) {
  let value: number | undefined
  return points.map(([step, loss]): [number, number] => {
    value = value === undefined ? loss : value * weight + loss * (1 - weight)
    return [step, value]
  })
}

/** A learning rate in the short scientific form the page uses everywhere: `1e-4`, `2.5e-5`. */
export function formatLearningRate(value: number | undefined | null): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return ''
  if (value === 0) return '0'
  const [mantissa, exponent] = value.toExponential().split('e')
  const digits = Number(Number(mantissa).toPrecision(3))
  return `${digits}e${Number(exponent)}`
}

export function parseLearningRate(text: string): number | null {
  const value = Number(text.trim())
  return text.trim() && Number.isFinite(value) ? value : null
}

// The new-run form.

export const COMMON_FIELDS = [
  'max_steps',
  'learning_rate',
  'batch_size',
  'gradient_accumulation_steps',
  'lora_r',
  'lora_alpha',
] as const

export const ADVANCED_FIELDS = [
  'save_every',
  'warmup_steps',
  'valid_every',
  'seed',
  'gradient_checkpointing',
  'length_bucket_enabled',
] as const

export type FormField = (typeof COMMON_FIELDS)[number] | (typeof ADVANCED_FIELDS)[number]

export interface RunForm {
  name: string
  values: TrainValues
}

/** The fields the recommendation decides; the run cannot start while one is unset. */
export const TUNED = ['max_steps', 'batch_size', 'gradient_accumulation_steps'] as const

export type FormErrors = Partial<Record<FormField | 'name', string>>

/** Message keys of what is wrong with the form, by field. */
export function validateRunForm(form: RunForm, included: number): FormErrors {
  const errors: FormErrors = {}
  const { values } = form
  if (!form.name.trim()) errors.name = 'page_models.error_name'
  const positive = [
    'max_steps',
    'batch_size',
    'gradient_accumulation_steps',
    'lora_r',
    'lora_alpha',
    'save_every',
  ] as const
  for (const field of positive) {
    const value = values[field]
    if (value === undefined || value === null || value === 0) {
      if ((TUNED as readonly string[]).includes(field)) errors[field] = 'page_models.error_not_set'
      else errors[field] = 'page_models.error_positive'
    } else if (!Number.isInteger(value) || value <= 0) errors[field] = 'page_models.error_positive'
  }
  for (const field of ['warmup_steps', 'valid_every', 'seed'] as const) {
    const value = values[field]
    if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
      errors[field] = 'page_models.error_not_negative'
    }
  }
  const rate = values.learning_rate
  if (rate === undefined || !(rate > 0 && rate <= 0.1))
    errors.learning_rate = 'page_models.error_learning_rate'
  if (!errors.batch_size && values.batch_size && included > 0 && values.batch_size > included) {
    errors.batch_size = 'page_models.error_batch_too_large'
  }
  return errors
}

/** Samples per optimizer step and the epochs the plan covers. */
export function epochHint(values: TrainValues, included: number) {
  const perStep = (values.batch_size ?? 0) * (values.gradient_accumulation_steps ?? 0)
  const epochs = included ? ((values.max_steps ?? 0) * perStep) / included : 0
  return { perStep, epochs: Math.round(epochs), few: included > 0 && included <= perStep }
}

/** A name no run of the project has yet: `name`, then `name 2`, `name 3`, ... */
export function uniqueRunName(name: string, taken: readonly string[]): string {
  const used = new Set(taken)
  if (!used.has(name)) return name
  for (let index = 2; ; index += 1) {
    const candidate = `${name} ${index}`
    if (!used.has(candidate)) return candidate
  }
}

/** Minutes and seconds of a duration. */
export function splitDuration(seconds: number) {
  const whole = Math.max(0, Math.round(seconds))
  return { minutes: Math.floor(whole / 60), seconds: whole % 60 }
}

/** Whether what the check model heard may replace the text without losing what a person wrote:
 * a recording waiting for review, or a text known to be the transcription's own. */
export function canAdoptCheck(
  material: Pick<Material, 'check_text' | 'edited' | 'needs_review'>,
): boolean {
  if (!material.check_text || material.edited === true) return false
  return material.needs_review || material.edited === false
}
