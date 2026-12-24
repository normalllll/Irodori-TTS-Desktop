import { http, HttpResponse, type HttpHandler } from 'msw'
import type { AsrResponse, EnvironmentResponse, ResourcesResponse } from '@/api/resources'
import type { TaskView } from '@/api/settings'
import { emitTaskEvent, onTaskEvent } from '@/api/taskEvents'
import type { TaskEvent } from '@/api/types'
import { beginDownload } from '@/features/start/downloadStore'
import { laneOf, useTaskStore } from '@/stores/tasks'
import { mockUrl, refusal } from './http'

/**
 * Picked with `?scenario=` on the address the app is opened at:
 * `training` (default) has models missing and the simulated training running; the others are
 * idle apart from what they describe: `missing` (the compute environment too), `downloading`,
 * `failed`, `ready`, `addon` (a transcription model that only lacks its add-on) and `long` (very
 * long paths and names).
 */
const SCENARIOS = [
  'training',
  'missing',
  'downloading',
  'failed',
  'ready',
  'addon',
  'long',
] as const
export type Scenario = (typeof SCENARIOS)[number]

function fromAddress(): Scenario {
  const wanted = new URLSearchParams(globalThis.location?.search).get('scenario')
  return SCENARIOS.find((name) => name === wanted) ?? 'training'
}

const LONG_FOLDER =
  'D:\\Users\\a-rather-long-account-name\\Documents\\Speech Projects\\Japanese voice acting recordings\\2026 spring session\\Irodori TTS Desktop portable copy with a very descriptive folder name'

interface Entry {
  key: string
  title: string | { key: string; params?: Record<string, unknown> }
  tier: 'speech' | 'recommended' | 'optional'
  reason: { key: string; params?: Record<string, unknown> }
  backend: string | null
  base: string | null
  variant: string | null
  size: number
}

const NAME = 'Irodori-TTS v5 Small'
const base = (key: string, params: Record<string, unknown>) => ({ key, params })

const COMPUTE = 'pytorch'

const CATALOGUE: Entry[] = [
  {
    key: COMPUTE,
    title: { key: 'pytorch.title' },
    tier: 'speech',
    reason: base('pytorch.reason', { label: 'PyTorch 2.11 · CUDA 12.8' }),
    backend: null,
    base: null,
    variant: null,
    size: 2_754_860_811,
  },
  {
    key: 'speech',
    title: base('models.base_title', { name: NAME }),
    tier: 'speech',
    reason: base('models.speech_reason', { need: 7 }),
    backend: null,
    base: 'v5-small',
    variant: null,
    size: 4_754_690_844,
  },
  {
    key: 'variant:v5-small:low_vram',
    title: base('models.low_vram_title', { name: NAME }),
    tier: 'speech',
    reason: base('models.low_vram_reason', { need: 5, standard: 7 }),
    backend: null,
    base: 'v5-small',
    variant: 'low_vram',
    size: 1_428_181_094,
  },
  {
    key: 'whisper-large-v3',
    title: 'Whisper large-v3',
    tier: 'recommended',
    reason: { key: 'models.main_reason' },
    backend: 'whisper-large-v3',
    base: null,
    variant: null,
    size: 3_090_000_000,
  },
  {
    key: 'qwen3-asr',
    title: 'Qwen3-ASR 1.7B',
    tier: 'recommended',
    reason: { key: 'models.check_reason' },
    backend: 'qwen3-asr',
    base: null,
    variant: null,
    size: 4_540_000_000,
  },
  {
    key: 'anime-whisper',
    title: 'Anime Whisper',
    tier: 'optional',
    reason: { key: 'asr.hint_anime_whisper' },
    backend: 'anime-whisper',
    base: null,
    variant: null,
    size: 3_090_000_000,
  },
]

/** Listed only in the `addon` scenario, where its files are there and its add-on is not. */
const FUN_ASR = 'fun-asr-nano'
const FUN_ASR_ENTRY: Entry = {
  key: FUN_ASR,
  title: 'Fun-ASR-Nano',
  tier: 'optional',
  reason: { key: 'asr.hint_fun_asr_nano' },
  backend: FUN_ASR,
  base: null,
  variant: null,
  size: 1_989_673_380,
}
const FUN_ASR_ADDON = {
  key: 'funasr',
  title: base('asr.addon_title', { name: FUN_ASR_ENTRY.title }),
  size: 57_671_680,
}

const ASR: Pick<AsrResponse, 'addons' | 'backends'> = {
  addons: [],
  backends: [
    ['whisper-large-v3', 'Whisper large-v3', 5.0, true],
    ['qwen3-asr', 'Qwen3-ASR 1.7B', 5.5, true],
    ['anime-whisper', 'Anime Whisper', 4.5, false],
    [FUN_ASR, 'Fun-ASR-Nano', 3.5, false],
  ].map(([key, title, vram, recommended]) => ({
    key: key as string,
    title: title as string,
    addon: null,
    vram: vram as number,
    size: 3_000_000_000,
    models_ready: false,
    ready: false,
    missing: [],
    frees: 0,
    removes_addon: key === 'qwen3-asr',
    recommended: recommended as boolean,
    hint: '',
  })),
}

/** The transcription models with the saved choice as far as it is installed. */
function asrResponse(): AsrResponse {
  const listed = ASR.backends.filter((backend) => catalogue().some((e) => e.key === backend.key))
  const backends = listed.map((backend) => {
    const { key, title } = backend
    const { size } = entry(key)
    const models = installed.has(key) || lacksAddon(key)
    const missing = lacksAddon(key) ? [FUN_ASR_ADDON] : models ? [] : [{ key, title, size }]
    return {
      ...backend,
      size,
      models_ready: models,
      frees: models ? size : 0,
      ready: installed.has(key),
      missing,
    }
  })
  const { check } = mockAsrChoice
  const main =
    lacksAddon(FUN_ASR) && mockAsrChoice.main === 'whisper-large-v3' ? FUN_ASR : mockAsrChoice.main
  const ready = (key: string) => installed.has(key)
  const first = backends.find((backend) => backend.ready)?.key ?? null
  const useMain = ready(main) ? main : ready(check) ? check : first
  const useCheck = useMain && ready(check) && check !== useMain ? check : 'none'
  return { main, check, use_main: useMain, use_check: useCheck, addons: ASR.addons, backends }
}

/** The saved choice, which the settings mock changes. */
export const mockAsrChoice = { main: 'whisper-large-v3', check: 'qwen3-asr' }

/** What a transcription would use, and what it would have to download. */
export function mockTranscription() {
  const asr = asrResponse()
  const main = asr.backends.find((backend) => backend.key === asr.main)!
  return {
    needed: asr.use_main ? [] : main.missing,
    check: asr.use_check !== 'none',
  }
}

interface Download {
  id: string
  kind: 'models' | 'pytorch'
  keys: string[]
  index: number
  /** Megabytes of the current model. */
  step: number
  status: 'running' | 'stopped' | 'completed'
}

const FAILURE = {
  key: 'connection.download_failed',
  params: { reason: { key: 'connection.timeout' } },
}
const MB_PER_TICK = 60
const TICK_MS = 500

let scenario: Scenario = 'training'
let installed = new Set<string>()
let download: Download | null = null
let failed: { id: string; item: string } | null = null
let sequence = 0
let timer: ReturnType<typeof setInterval> | undefined
let announced = false

const catalogue = () => (scenario === 'addon' ? [...CATALOGUE, FUN_ASR_ENTRY] : CATALOGUE)
const lacksAddon = (key: string) =>
  scenario === 'addon' && key === FUN_ASR && !installed.has(FUN_ASR)
const entry = (key: string) => catalogue().find((item) => item.key === key)!
/** The bytes still to download. */
const remaining = (key: string) =>
  installed.has(key) ? 0 : lacksAddon(key) ? FUN_ASR_ADDON.size : entry(key).size
const megabytes = (key: string) =>
  Math.round((lacksAddon(key) ? FUN_ASR_ADDON.size : entry(key).size) / 1e6)

/** Puts the mock back to the start of `next`. */
export function resetStartMock(next: Scenario = 'training'): void {
  clearInterval(timer)
  timer = undefined
  scenario = next
  download = null
  failed = null
  announced = false
  installed = new Set(
    next === 'ready'
      ? [COMPUTE, 'speech', 'variant:v5-small:low_vram', 'whisper-large-v3', 'qwen3-asr']
      : next === 'failed' || next === 'addon'
        ? [COMPUTE, 'speech']
        : next === 'missing'
          ? []
          : next === 'training'
            ? [COMPUTE, 'whisper-large-v3', 'qwen3-asr']
            : [COMPUTE],
  )
  if (next === 'failed') failed = { id: 'mock-download-failed', item: 'qwen3-asr' }
  if (next === 'downloading') {
    download = {
      id: 'mock-download-0',
      kind: 'models',
      keys: ['speech', 'whisper-large-v3', 'qwen3-asr'],
      index: 0,
      step: 1240,
      status: 'running',
    }
  }
}

function publish(event: TaskEvent): void {
  useTaskStore.getState().apply(event)
  emitTaskEvent(event)
}

function progress(task: Download): TaskEvent {
  const key = task.keys[task.index]!
  return {
    task_id: task.id,
    kind: task.kind,
    event: 'progress',
    step: task.step,
    total: megabytes(key),
    item: key,
    ...(task.kind === 'pytorch' ? { stage: 'download' } : {}),
  }
}

function tick(): void {
  const task = download
  if (!task || task.status !== 'running') return
  const key = task.keys[task.index]!
  task.step = Math.min(megabytes(key), task.step + MB_PER_TICK)
  publish(progress(task))
  if (task.step < megabytes(key)) return
  installed.add(key)
  if (task.index + 1 < task.keys.length) {
    task.index += 1
    task.step = 0
    return
  }
  task.status = 'completed'
  publish({
    task_id: task.id,
    kind: task.kind,
    event: 'result',
    result: { status: 'completed' },
  })
}

/** Starts reporting what the scenario describes, once something listens. */
function follow(): void {
  if (failed && !announced) {
    announced = true
    publish({
      task_id: failed.id,
      kind: 'models',
      event: 'error',
      item: failed.item,
      message: FAILURE,
    })
  }
  if (download?.status === 'running' && !timer) {
    // As if it had been started from the page, so the models after this one are queued.
    beginDownload(Object.fromEntries(download.keys.map((key) => [key, remaining(key)])))
    publish(progress(download))
    timer = setInterval(tick, TICK_MS)
  }
}

function taskView(task: Partial<TaskView> & Pick<TaskView, 'id' | 'kind' | 'status'>): TaskView {
  return {
    created: '2026-12-10T21:14:05',
    step: 0,
    total: 0,
    progress: 0,
    message: '',
    ...task,
  }
}

function records(): TaskView[] {
  const tasks: TaskView[] = []
  if (download && download.status !== 'completed') {
    const key = download.keys[download.index]!
    tasks.push(
      taskView({
        id: download.id,
        kind: download.kind,
        status: download.status,
        step: download.step,
        total: megabytes(key),
        ...{ item: key, rate: download.status === 'running' ? 118.4 : null },
      }),
    )
  }
  if (failed) {
    tasks.push(
      taskView({
        id: failed.id,
        kind: 'models',
        status: 'failed',
        message: FAILURE,
        ...{ item: failed.item },
      }),
    )
  }
  tasks.push(
    taskView({
      id: 'mock-history-train',
      kind: 'train',
      status: 'interrupted',
      created: '2026-12-08T18:02:41',
    }),
    taskView({
      id: 'mock-history-init',
      kind: 'initialize',
      status: 'completed',
      created: '2026-12-08T17:55:12',
    }),
  )
  return tasks
}

function resources(): ResourcesResponse {
  const long = scenario === 'long'
  const downloads = catalogue().map((item) => ({
    ...item,
    title:
      long && item.backend
        ? `${item.title as string} · fine-tuned for very long recorded Japanese dialogue, revision 2026-11`
        : (item.title as string),
    installed: installed.has(item.key),
    missing_size: remaining(item.key),
  }))
  const speech = CATALOGUE.some(
    (item) => item.tier === 'speech' && item.key !== COMPUTE && installed.has(item.key),
  )
  return {
    ready: speech,
    speech_ready: speech,
    compute_ready: installed.has(COMPUTE),
    pytorch_sources: [
      { key: 'official', host: 'download.pytorch.org' },
      { key: 'aliyun', host: 'mirrors.aliyun.com' },
      { key: 'nju', host: 'mirror.nju.edu.cn' },
      { key: 'sjtu', host: 'mirror.sjtu.edu.cn' },
    ],
    size_gb: speech ? 5.2 : null,
    bases: speech
      ? [
          {
            id: 'v5-small',
            name: NAME,
            source: 'catalog',
            repo: 'Aratako/Irodori-TTS-500M-v5',
            revision: '47376ee24834d7a05a48ebabfe3cde29b3c5e214',
            has_standard: installed.has('speech'),
            variants: installed.has('variant:v5-small:low_vram') ? ['low_vram'] : [],
            bytes: installed.has('variant:v5-small:low_vram') ? 6_182_871_938 : 4_754_690_844,
          },
        ]
      : [],
    downloads: downloads as ResourcesResponse['downloads'],
    disk_free: long ? 6_400_000_000 : 214_000_000_000,
  }
}

function environment(): EnvironmentResponse {
  const root = scenario === 'long' ? LONG_FOLDER : 'D:\\Irodori TTS'
  return {
    version: '0.3.0',
    device: {
      gpu: { name: 'NVIDIA GeForce RTX 4070', driver: '581.29', total_mib: 12282, used_mib: 1204 },
      torch: '2.11.0+cu128',
      cuda: '12.8',
      python: '3.12.13',
      system: 'Windows 11',
      cpu: 'AMD Ryzen 7 7800X3D 8-Core Processor',
      memory: 34_200_000_000,
    },
    card_memory_gb: 12,
    data_root: `${root}\\data`,
    cache_root: `${root}\\.cache`,
    long_paths: false,
    paths_too_long: scenario === 'long' ? [`${root}\\data`] : [],
  }
}

const busyRefusal = () =>
  HttpResponse.json({ error: { key: 'api.busy_downloading' } }, { status: 409 })

/** Downloads run in a lane of their own: only another download holds one up. */
const busy = () =>
  Object.values(useTaskStore.getState().tasks).some((task) => laneOf(task.kind) === 'download')

function startDownload(keys: string[]) {
  sequence += 1
  // As the backend does, the compute environment comes first.
  const ordered = [...keys].sort((a, b) => Number(b === COMPUTE) - Number(a === COMPUTE))
  download = {
    id: `mock-download-${sequence}`,
    kind: ordered.length === 1 && ordered[0] === COMPUTE ? 'pytorch' : 'models',
    keys: ordered,
    index: 0,
    step: 0,
    status: 'running',
  }
  failed = null
  publish(progress(download))
  follow()
  return download.id
}

function stopDownload(): boolean {
  if (download?.status !== 'running') return false
  download.status = 'stopped'
  publish({ task_id: download.id, kind: download.kind, event: 'cancelled' })
  return true
}

const busyState = () => {
  const running = Object.values(useTaskStore.getState().tasks)[0]
  return {
    busy: running !== undefined,
    task: running ? taskView({ id: running.id, kind: running.kind, status: 'running' }) : undefined,
    saves_on_stop: running?.kind === 'train',
  }
}

const guard =
  (answer: (request: Request, params: Record<string, string>) => Response | Promise<Response>) =>
  ({ request, params }: { request: Request; params: object }) =>
    refusal(request) ?? answer(request, params as Record<string, string>)

export const startHandlers: HttpHandler[] = [
  http.get(
    mockUrl('/v1/resources'),
    guard(() => {
      follow()
      return HttpResponse.json(resources())
    }),
  ),
  http.get(
    mockUrl('/v1/environment'),
    guard(() => HttpResponse.json(environment())),
  ),
  http.get(
    mockUrl('/v1/asr'),
    guard(() => HttpResponse.json(asrResponse())),
  ),
  http.delete(
    mockUrl('/v1/asr/models/:key'),
    guard((_, params) => {
      installed.delete(params.key!)
      return HttpResponse.json(asrResponse())
    }),
  ),
  http.delete(
    mockUrl('/v1/resources/bases/:id'),
    guard(() => {
      installed.delete('speech')
      installed.delete('variant:v5-small:low_vram')
      return HttpResponse.json(resources())
    }),
  ),
  http.post(
    mockUrl('/v1/resources/downloads'),
    guard(async (request) => {
      if (busy()) return busyRefusal()
      const { keys } = (await request.json()) as { keys: string[] }
      return HttpResponse.json({ task_id: startDownload(keys) })
    }),
  ),
  ...['verify', 'repair'].map((action) =>
    http.post(
      mockUrl(`/v1/resources/${action}`),
      guard(() => {
        if (busy()) return busyRefusal()
        return HttpResponse.json({ task_id: startDownload(['speech']) })
      }),
    ),
  ),
  http.post(
    mockUrl('/v1/resources/pytorch/import'),
    guard(() => {
      if (busy()) return busyRefusal()
      return HttpResponse.json({ task_id: startDownload([COMPUTE]) })
    }),
  ),
  http.post(
    mockUrl('/v1/model-packs/import'),
    guard(() => {
      if (busy()) return busyRefusal()
      sequence += 1
      const id = `mock-import-${sequence}`
      installed.add('speech')
      publish({ task_id: id, kind: 'import_models', event: 'queued' })
      const result = {
        status: 'completed',
        base: 'Irodori-TTS v5 Small',
        imported: [],
        rejected: [],
      }
      setTimeout(
        () => publish({ task_id: id, kind: 'import_models', event: 'result', result }),
        300,
      )
      return HttpResponse.json({ task_id: id })
    }),
  ),
  http.get(
    mockUrl('/v1/tasks'),
    guard(() => {
      follow()
      return HttpResponse.json({ tasks: records() })
    }),
  ),
  http.get(
    mockUrl('/v1/tasks/busy'),
    guard(() => HttpResponse.json(busyState())),
  ),
  http.post(mockUrl('/v1/tasks/:id/cancel'), ({ request, params }) => {
    const refused = refusal(request)
    if (refused) return refused
    if (!download || download.id !== params.id) return undefined
    if (!stopDownload()) return new HttpResponse(null, { status: 409 })
    return HttpResponse.json(records().find((task) => task.id === params.id))
  }),
  http.post(
    mockUrl('/v1/tasks/stop'),
    guard(() => {
      stopDownload()
      return HttpResponse.json(busyState())
    }),
  ),
  http.get(
    mockUrl('/v1/tasks/:id/detail'),
    guard((_request, params) => {
      const record = records().find((task) => task.id === params.id)
      return record ? HttpResponse.json(record) : new HttpResponse(null, { status: 404 })
    }),
  ),
  http.post(
    mockUrl('/v1/tasks/:id/force-stop'),
    guard(() => {
      stopDownload()
      return HttpResponse.json({ ok: true })
    }),
  ),
]

resetStartMock(fromAddress())

// The scenarios other than `training` describe an app in which no training runs, so the events
// of the simulated trainings are taken back out of the task store.
if (scenario !== 'training') {
  onTaskEvent((event) => {
    // Announced rather than only applied, so that no follower restores it from the records.
    if (event.kind === 'train' && event.event !== 'cancelled') {
      publish({ ...event, event: 'cancelled' })
    }
  })
}

/** Whether tasks that compute can start: the backend refuses them without PyTorch. */
export const mockComputeReady = (): boolean => installed.has(COMPUTE)

/** For the settings mock, which shows the same folders. */
export const mockEnvironment = environment
