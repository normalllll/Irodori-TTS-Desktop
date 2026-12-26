import { isMessageKey, type Message } from '@/api/messages'
import type {
  AsrResponse,
  DownloadView,
  EnvironmentResponse,
  ResourcesResponse,
} from '@/api/resources'
import type { RunningTask } from '@/stores/tasks'

/** A text field of the API, which the schema describes too loosely to translate. */
export const asMessage = (value: unknown): Message => value as Message

/** Task kinds that fetch models or the compute environment. */
export const DOWNLOAD_KINDS: ReadonlySet<string> = new Set([
  'resources',
  'models',
  'addon',
  'pytorch',
])

/** The compute environment (PyTorch), listed first among the required downloads. */
export const COMPUTE_KEY = 'pytorch'

/** Card memory the backend leaves to the system on top of a model's own peak, in GB. */
const FIT_RESERVE_GB = 1.5
const SPEECH_KEY = 'speech'

export const runningDownload = (tasks: Record<string, RunningTask>): RunningTask | undefined =>
  Object.values(tasks).find((task) => DOWNLOAD_KINDS.has(task.kind))

/** The card, in whole GB, that a model with this peak fits next to the system. */
export const cardFor = (peak: number): number => Math.ceil(peak + FIT_RESERVE_GB)

/** Whole GB of card memory a model needs, or null when there is no figure. */
export function cardNeed(item: DownloadView, asr: AsrResponse | undefined): number | null {
  if (item.backend) {
    const vram = asr?.backends.find((backend) => backend.key === item.backend)?.vram
    return vram === undefined ? null : cardFor(vram)
  }
  // Base models carry their need in the reason the backend words for them.
  const reason: unknown = item.reason
  const need = isMessageKey(reason) ? reason.params?.need : undefined
  return typeof need === 'number' ? need : null
}

/** Whether a model fits the card; an unknown card or figure counts as fitting. */
export function fits(
  item: DownloadView,
  asr: AsrResponse | undefined,
  memoryGb: number | null | undefined,
): boolean {
  const need = cardNeed(item, asr)
  return memoryGb === null || memoryGb === undefined || need === null || need <= memoryGb
}

/** The transcription model in use when only its add-on is missing, and the bytes of that. */
export function addonNeeded(
  asr: AsrResponse | undefined,
): { key: string; title: string; bytes: number } | null {
  const main = asr?.backends.find((backend) => backend.key === asr.main)
  if (!main || !main.models_ready || main.ready) return null
  return {
    key: main.key,
    title: main.title,
    bytes: main.missing.reduce((sum, item) => sum + item.size, 0),
  }
}

/** Transcription models to suggest to someone who has none: the recommended and configured ones
 * that fit the card, or another that does when none of them fits. One that is installed, or
 * lacks only its add-on, is enough to work with, so nothing more is asked for then. */
function recommendedKeys(
  downloads: DownloadView[],
  asr: AsrResponse | undefined,
  memoryGb: number | null | undefined,
): Set<string> {
  const backends = downloads.filter((item) => item.backend)
  if (backends.some((item) => item.installed)) return new Set()
  const addon = addonNeeded(asr)
  if (addon) return new Set([addon.key])
  const wanted = backends.filter(
    (item) => item.tier === 'recommended' || item.key === asr?.main || item.key === asr?.check,
  )
  const fitting = (items: DownloadView[]) => items.filter((item) => fits(item, asr, memoryGb))
  const chosen = fitting(wanted)
  return new Set((chosen.length > 0 ? chosen : fitting(backends).slice(0, 1)).map((d) => d.key))
}

/** The default base model, or its low video memory variant when only that one fits. */
function requiredItem(
  downloads: DownloadView[],
  asr: AsrResponse | undefined,
  memoryGb: number | null | undefined,
): DownloadView | undefined {
  const standard = downloads.find((item) => item.key === SPEECH_KEY)
  if (!standard || fits(standard, asr, memoryGb)) return standard
  const low = downloads.find(
    (item) => item.base === standard.base && item.variant === 'low_vram' && !item.installed,
  )
  return low && fits(low, asr, memoryGb) ? low : standard
}

/** What the main button downloads: a base model if none is usable, plus the recommended
 * models that fit the card. */
export function chosenDownloads(
  resources: ResourcesResponse,
  asr: AsrResponse | undefined,
  memoryGb: number | null | undefined,
): DownloadView[] {
  const wanted = recommendedKeys(resources.downloads, asr, memoryGb)
  if (!resources.compute_ready) wanted.add(COMPUTE_KEY)
  let repair: string | undefined
  if (!resources.speech_ready) {
    const required = requiredItem(resources.downloads, asr, memoryGb)
    if (required) {
      wanted.add(required.key)
      // A variant counts as installed without the shared files; downloading it brings them.
      if (required.variant) repair = required.key
    }
  }
  return resources.downloads.filter(
    (item) => wanted.has(item.key) && (item.key === repair || !item.installed),
  )
}

export type Blocker = 'gpu' | 'disk'

export const neededBytes = (items: DownloadView[]): number =>
  items.reduce((sum, item) => sum + item.missing_size, 0)

/** What on this computer keeps the app from working, besides missing models. */
export function blockers(
  environment: EnvironmentResponse | undefined,
  resources: ResourcesResponse,
  chosen: DownloadView[],
): Blocker[] {
  const found: Blocker[] = []
  if (environment && !environment.device.gpu) found.push('gpu')
  if (neededBytes(chosen) > resources.disk_free) found.push('disk')
  return found
}

export interface Summary {
  state: 'downloading' | 'ready' | 'missing' | 'failed'
  /** Models and computer requirements still open. */
  open: number
  neededBytes: number
  freeBytes: number
  /** The keys the main button asks for. */
  keys: string[]
  blockers: Blocker[]
  primary: 'download' | 'create'
}

export interface SummaryInput {
  resources: ResourcesResponse
  asr?: AsrResponse
  environment?: EnvironmentResponse
  downloading: boolean
  /** Keys whose last download failed. */
  failed: ReadonlySet<string>
}

export function summarize({
  resources,
  asr,
  environment,
  downloading,
  failed,
}: SummaryInput): Summary {
  const chosen = chosenDownloads(resources, asr, environment?.card_memory_gb)
  const blocking = blockers(environment, resources, chosen)
  const open = chosen.length + blocking.length
  const state = downloading
    ? 'downloading'
    : chosen.some((item) => failed.has(item.key))
      ? 'failed'
      : open === 0 && resources.speech_ready && resources.compute_ready
        ? 'ready'
        : 'missing'
  return {
    state,
    open,
    neededBytes: neededBytes(chosen),
    freeBytes: resources.disk_free,
    keys: chosen.map((item) => item.key),
    blockers: blocking,
    primary:
      chosen.length > 0 || !resources.speech_ready || !resources.compute_ready
        ? 'download'
        : 'create',
  }
}

export type ModelState =
  'installed' | 'downloading' | 'queued' | 'failed' | 'paused' | 'too-large' | 'missing'

export interface ModelStateInput {
  item: DownloadView
  asr?: AsrResponse
  memoryGb?: number | null
  downloading: boolean
  /** The model the running task reports on. */
  current: string | null
  requested: readonly string[]
  failed: ReadonlySet<string>
  paused: ReadonlySet<string>
}

export function modelState({
  item,
  asr,
  memoryGb,
  downloading,
  current,
  requested,
  failed,
  paused,
}: ModelStateInput): ModelState {
  if (downloading && current === item.key) return 'downloading'
  if (item.installed) return 'installed'
  if (downloading && requested.includes(item.key)) return 'queued'
  if (failed.has(item.key)) return 'failed'
  if (paused.has(item.key)) return 'paused'
  return fits(item, asr, memoryGb) ? 'missing' : 'too-large'
}

export interface OverallProgress {
  doneBytes: number
  totalBytes: number
}

/** Progress over everything that was asked for; a task alone when that is not known. */
export function overallProgress(
  task: Pick<RunningTask, 'step' | 'total'>,
  requestedBytes: Record<string, number>,
  installed: ReadonlySet<string>,
  current: string | null,
): OverallProgress {
  const keys = Object.keys(requestedBytes)
  // The backend counts download steps in megabytes.
  const currentBytes = task.step * 1e6
  if (keys.length === 0) return { doneBytes: currentBytes, totalBytes: task.total * 1e6 }
  const totalBytes = keys.reduce((sum, key) => sum + requestedBytes[key]!, 0)
  let doneBytes = keys
    .filter((key) => installed.has(key) && key !== current)
    .reduce((sum, key) => sum + requestedBytes[key]!, 0)
  if (current === null || !installed.has(current)) doneBytes += currentBytes
  // The size of a base model includes the files all of them share, which come first and are not
  // in the total of the model's own download.
  if (current !== null && !installed.has(current)) {
    doneBytes += Math.max(0, (requestedBytes[current] ?? 0) - task.total * 1e6)
  }
  return { doneBytes: Math.min(doneBytes, totalBytes), totalBytes }
}
