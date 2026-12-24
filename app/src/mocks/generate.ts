import { http, HttpResponse, type HttpHandler } from 'msw'
import {
  fileName,
  type BatchItem,
  type GenerationSettings,
  type HistoryRecord,
  type ParsedItem,
  type ParseRequest,
} from '@/api/generation'
import { emitTaskEvent } from '@/api/taskEvents'
import type { TaskEvent } from '@/api/types'
import { useTaskStore } from '@/stores/tasks'
import { mockWav } from './audio'
import { mockUrl, refusal } from './http'
import { mockExportsLines } from './settings'
import { mockComputeReady } from './start'

/*
 * The routes of the Generate page. The LoRA models of `GET /v1/lora-models` come from the mock of the
 * models page, so the ids here name its LoRA models.
 */

const STEP_INTERVAL = 60
const GENERATIONS = 'C:\\Irodori\\generations'
const REFERENCES = 'C:\\Irodori\\references'

/** What a record calls the LoRA models of the models page's mock. */
const MODEL_NAMES: Record<string, string> = {
  'r-sora-1': 'sora_announcer_highquality_2026_final_version',
  'r-haru-1': 'Run 1',
  'kaede-narration': 'kaede-narration',
}

const DEFAULTS: GenerationSettings = {
  voice_caption: '',
  style_caption: '',
  references: [],
  trim_tail: true,
  steps: 40,
  seed: -1,
  num_candidates: 1,
  seconds: 0,
  duration_scale: 1,
  cfg_text: 3,
  cfg_voice: 3,
  cfg_style: 5,
  cfg_tag: 5,
  cfg_speaker: 5,
  speaker_strength: 1,
}

const reference = (name: string, duration: number, missing = false) => ({
  id: name,
  path: `${REFERENCES}\\${name}`,
  name,
  duration,
  missing,
})

function seedParameters(): Map<string, GenerationSettings> {
  return new Map<string, GenerationSettings>([
    [
      'r-sora-1',
      {
        ...DEFAULTS,
        references: [reference('yui_calm_01.wav', 8.2), reference('yui_smile_04.wav', 5.7)],
        style_caption: 'Warm and slightly hushed',
        num_candidates: 3,
      },
    ],
    [
      'r-haru-1',
      {
        ...DEFAULTS,
        references: [reference('a_very_long_reference_recording_name_take_0012.wav', 0, true)],
      },
    ],
  ])
}

const SAMPLES: [text: string, seconds: number, minutesAgo: number][] = [
  [
    '[gentle, reassuring]大丈夫だよ。[soft inhalation]ゆっくりでいいから、話してみて。<slow>今日はもう、何も心配しなくていいの。</slow>[pause][playful, teasing]ほら、ちゃんとこっち見て',
    11.4,
    0,
  ],
  ['[calm]その夜、町には雪が降りはじめた。', 9.8, 3],
  ['<whisper>ここだけの話なんだけど、実はもう知ってたんだ。</whisper>', 6.1, 12],
]

const FILLERS = [
  'おはようございます。今日はとてもいい天気ですね。',
  '[cheerful]いらっしゃいませ！ご注文はお決まりですか？',
  '次の電車は、まもなく三番線に到着します。',
]

function settingsRequest(settings: GenerationSettings, text: string): HistoryRecord['request'] {
  return {
    text,
    voice_caption: settings.voice_caption.trim() || null,
    style_caption: settings.style_caption.trim() || null,
    ref_wavs: settings.references.length ? settings.references.map((item) => item.path) : null,
    num_steps: settings.steps,
    num_candidates: settings.num_candidates,
    seed: settings.seed >= 0 ? settings.seed : null,
    seconds: settings.seconds || null,
    duration_scale: settings.duration_scale,
    cfg_scale_text: settings.cfg_text,
    cfg_scale_voice: settings.cfg_voice,
    cfg_scale_style: settings.cfg_style,
    cfg_scale_tag: settings.cfg_tag,
    cfg_scale_speaker: settings.cfg_speaker,
    speaker_kv_scale: null,
    trim_tail: settings.trim_tail,
    lora_adapter: null,
  }
}

function newRecord(
  id: string,
  loraModelId: string | null,
  settings: GenerationSettings,
  text: string,
  duration: number,
  created: Date,
): HistoryRecord {
  const count = settings.num_candidates
  const names = Array.from({ length: count }, (_, index) =>
    index === 0 ? 'audio.wav' : `audio_${index + 1}.wav`,
  )
  return {
    id,
    created: created.toISOString(),
    lora_model: loraModelId ? (MODEL_NAMES[loraModelId] ?? loraModelId) : '',
    lora_model_id: loraModelId,
    audio: `${GENERATIONS}\\${id}\\audio.wav`,
    duration,
    seed: settings.seed >= 0 ? settings.seed : 1834201,
    candidates: names.map((name) => `${GENERATIONS}\\${id}\\${name}`),
    durations: names.map((_, index) => duration + index * 0.4),
    timings: [
      ['encode', 0.4],
      ['sample', 2.5],
      ['decode', 0.3],
    ],
    request: {
      ...settingsRequest(settings, text),
      lora_adapter: loraModelId ? `C:\\Irodori\\lora_models\\${loraModelId}` : null,
    },
  }
}

function seedHistory(): HistoryRecord[] {
  const sora = seedParameters().get('r-sora-1')!
  const rows = [
    ...SAMPLES,
    ...Array.from({ length: 21 }, (_, index): (typeof SAMPLES)[number] => [
      FILLERS[index % FILLERS.length]!,
      3 + (index % 5) * 1.3,
      40 + index * 190,
    ]),
  ]
  return rows.map(([text, seconds, minutes], index) =>
    newRecord(
      `mock-${String(index + 1).padStart(3, '0')}`,
      index % 7 === 6 ? null : 'r-sora-1',
      index === 0 ? sora : { ...DEFAULTS, seed: 1000 + index },
      text,
      seconds,
      new Date(Date.now() - minutes * 60_000),
    ),
  )
}

interface MockTask {
  id: string
  kind: 'generate' | 'batch'
  timer?: ReturnType<typeof setInterval>
}

let parameters = seedParameters()
let history = seedHistory()
let task: MockTask | null = null
let tasks = 0
let loaded = false

/** Returns the mock data to its first state; tests call it between cases. */
export function resetGenerateMock(): void {
  clearInterval(task?.timer)
  task = null
  tasks = 0
  setLoaded(false)
  parameters = seedParameters()
  history = seedHistory()
}

/** Tells of the compute process as the backend does: without a task. */
function setLoaded(value: boolean): void {
  if (loaded === value) return
  loaded = value
  emitTaskEvent({ task_id: '', kind: 'compute', event: 'model_state', loaded })
}

function emit(current: MockTask, event: string, fields: Record<string, unknown> = {}): void {
  const message: TaskEvent = { task_id: current.id, kind: current.kind, event, ...fields }
  // The page receives it as it would from `/events`.
  useTaskStore.getState().apply(message)
  emitTaskEvent(message)
}

function finish(current: MockTask, event: string, fields: Record<string, unknown>): void {
  clearInterval(current.timer)
  task = null
  emit(current, event, fields)
}

/** Calls `tick` until the task ends; `tick` finishes it itself. */
function run(
  kind: MockTask['kind'],
  total: number,
  tick: (current: MockTask, step: number) => void,
) {
  tasks += 1
  const current: MockTask = { id: `generate-task-${tasks}`, kind }
  task = current
  let step = 0
  let waiting = loaded ? 1 : 8
  setTimeout(() => {
    if (task !== current) return
    emit(current, 'queued', { status: 'queued' })
    if (!loaded) emit(current, 'stage', { message: { key: 'worker.loading_model' } })
    current.timer = setInterval(() => {
      if (waiting > 0) {
        waiting -= 1
        return
      }
      if (step === 0) {
        setLoaded(true)
        emit(current, 'running', { step, total })
      }
      step += 1
      tick(current, step)
    }, STEP_INTERVAL)
  })
  return current.id
}

function parseDelimited(text: string, delimiter: string): string[][] {
  return text
    .split(/\r?\n/)
    .map((line) => line.split(delimiter).map((cell) => cell.trim().replace(/^"(.*)"$/, '$1')))
}

type Column = 'text' | 'voice_caption' | 'style_caption' | 'file_name'

function parseItems({ text = '', format, path }: ParseRequest): ParsedItem[] {
  let items: Omit<ParsedItem, 'problem'>[]
  if (path) {
    items = [
      { row: 2, text: 'おはようございます。', file_name: 'greeting_morning' },
      { row: 3, text: '[cheerful]いらっしゃいませ！', file_name: 'greeting_shop' },
      {
        row: 4,
        text: '本日はご来店いただき、誠にありがとうございます。またのお越しを心よりお待ちしております。',
        file_name: 'greeting_shop',
      },
      { row: 5, text: '', file_name: 'empty_line' },
    ]
  } else if (format === 'lines') {
    items = (text ?? '')
      .split(/\r?\n/)
      .map((line, index) => ({ row: index + 1, text: line.trim() }))
      .filter((item) => item.text)
  } else {
    const rows = parseDelimited(text ?? '', format === 'csv' ? ',' : '\t')
    const header = (rows[0] ?? []).map((cell) => cell.toLowerCase())
    const named = header.includes('text')
    const column = (cells: string[], name: Column) => {
      const index = named ? header.indexOf(name) : name === 'text' ? 0 : -1
      return (index < 0 ? '' : (cells[index] ?? '')) || null
    }
    items = rows
      .map((cells, index) => ({ cells, row: index + 1 }))
      .slice(named ? 1 : 0)
      .filter(({ cells }) => cells.some(Boolean))
      .map(({ cells, row }) => ({
        row,
        text: column(cells, 'text') ?? '',
        voice_caption: column(cells, 'voice_caption'),
        style_caption: column(cells, 'style_caption'),
        file_name: column(cells, 'file_name'),
      }))
  }
  const seen = new Set<string>()
  return items.map((item) => {
    const name = item.file_name?.toLowerCase()
    let problem: ParsedItem['problem'] = null
    if (!item.text) problem = { key: 'batch.text_is_empty' }
    else if (name && /[<>:"/\\|?*]/.test(name)) problem = { key: 'batch.invalid_file_name' }
    else if (name && seen.has(name)) problem = { key: 'batch.duplicate_file_name' }
    if (name) seen.add(name)
    return { ...item, problem }
  })
}

const json = <T>(value: T) => HttpResponse.json(value as never)
const error = (status: number, key: string, params: Record<string, unknown> = {}) =>
  HttpResponse.json({ error: { key, params } }, { status })
const wav = (seconds: number, freq: number) =>
  new HttpResponse(mockWav(seconds, freq), { headers: { 'Content-Type': 'audio/wav' } })

type Resolver = Parameters<typeof http.get>[1]

/** Refuses requests without the token before `resolver` sees them. */
const guarded =
  (resolver: Resolver): Resolver =>
  (info) =>
    refusal(info.request) ?? resolver(info)

const loraModelOf = (request: Request) =>
  new URL(request.url).searchParams.get('lora_model_id') ?? 'default'

/** Mock file names: the LoRA model, the opening of the line when that is on, and when it was made. */
function exportName(record: HistoryRecord): string {
  const loraModel = record.lora_model || 'v5 Small'
  const line = record.request.text.replace(/\[[^\]]*\]|<[^>]*>/g, '').slice(0, 20)
  const time = record.created
    .slice(0, 19)
    .replace(/\D/g, '')
    .replace(/^(.{8})/, '$1-')
  return (
    [loraModel.slice(0, 20), mockExportsLines() && line, time].filter(Boolean).join('_') + '.wav'
  )
}

export const generateHandlers: HttpHandler[] = [
  http.get(
    mockUrl('/v1/compute'),
    guarded(() => json({ model_loaded: loaded })),
  ),

  http.post(
    mockUrl('/v1/compute/unload'),
    guarded(() => {
      if (task) return error(409, 'api.busy')
      setLoaded(false)
      return json({ model_loaded: false })
    }),
  ),

  http.get(
    mockUrl('/v1/history/:id/export-name'),
    guarded(({ params }) => {
      const record = history.find((item) => item.id === params.id)
      return record ? json({ name: exportName(record) }) : error(404, 'api.unknown_audio')
    }),
  ),

  http.get(
    mockUrl('/v1/generation/parameters'),
    guarded(({ request }) => json(parameters.get(loraModelOf(request)) ?? DEFAULTS)),
  ),

  http.put(
    mockUrl('/v1/generation/parameters'),
    guarded(async ({ request }) => {
      const settings = (await request.json()) as GenerationSettings
      parameters.set(loraModelOf(request), settings)
      return json(settings)
    }),
  ),

  http.post(
    mockUrl('/v1/generation/references'),
    guarded(async ({ request }) => {
      const { path } = (await request.json()) as { path: string }
      if (!/\.(wav|flac|mp3|ogg|aiff?)$/i.test(path)) {
        return error(400, 'page_generate.audio_wav_flac_mp3_ogg_aiff')
      }
      return json({ ...reference(fileName(path), 6.4), id: `${path}-${Date.now()}` })
    }),
  ),

  http.get(
    mockUrl('/v1/generation/references/:name/audio'),
    guarded(({ params }) => wav(4, 300 + (String(params.name).length % 7) * 60)),
  ),

  http.post(
    mockUrl('/v1/generation'),
    guarded(async ({ request }) => {
      if (!mockComputeReady()) return error(400, 'pytorch.needed')
      if (task) return error(409, 'api.busy')
      const body = (await request.json()) as {
        text: string
        lora_model_id: string | null
        settings: GenerationSettings
      }
      if (body.settings.references.length > 0 && body.settings.voice_caption.trim()) {
        return error(400, 'page_generate.voice_caption_with_reference')
      }
      const total = Math.min(body.settings.steps, 60)
      const id = run('generate', total, (current, step) => {
        if (step < total) return emit(current, 'progress', { step, total })
        // A text asking for it fails, to show how a failure looks.
        if (body.text.includes('失敗')) {
          return finish(current, 'error', {
            message: { key: 'api.text', params: { text: 'CUDA out of memory.' } },
          })
        }
        const record = newRecord(
          current.id,
          body.lora_model_id,
          body.settings,
          body.text,
          Math.max(1, Math.round(body.text.length / 8)),
          new Date(),
        )
        history = [record, ...history]
        finish(current, 'result', { result: record })
      })
      return json({ task_id: id })
    }),
  ),

  http.post(
    mockUrl('/v1/tasks/:id/cancel'),
    guarded(({ params }) => {
      // Another mock's task is left to its handler.
      if (task?.id !== String(params.id)) return undefined
      const current = task
      emit(current, 'stopping', { status: 'stop_requested' })
      finish(current, 'cancelled', { message: { key: 'tasks.stopped' } })
      return new HttpResponse(null, { status: 202 })
    }),
  ),

  http.get(
    mockUrl('/v1/history'),
    guarded(() => json({ records: history })),
  ),

  http.get(
    mockUrl('/v1/history/:id/audio'),
    guarded(({ request, params }) => {
      const record = history.find((item) => item.id === params.id)
      if (!record) return error(404, 'api.unknown_audio')
      const candidate = Number(new URL(request.url).searchParams.get('candidate') ?? 0)
      return wav(record.durations?.[candidate] ?? record.duration, 330 + candidate * 110)
    }),
  ),

  http.delete(
    mockUrl('/v1/history/:id'),
    guarded(({ params }) => {
      history = history.filter((item) => item.id !== params.id)
      return json({ ok: true })
    }),
  ),

  http.post(
    mockUrl('/v1/history/remove'),
    guarded(async ({ request }) => {
      const body = (await request.json()) as { record_ids: string[] }
      const removed = new Set(body.record_ids)
      const count = history.filter((item) => removed.has(item.id)).length
      history = history.filter((item) => !removed.has(item.id))
      return json({ count, failed: [] })
    }),
  ),

  http.post(
    mockUrl('/v1/history/export'),
    guarded(async ({ request }) => {
      const body = (await request.json()) as { record_ids: string[]; folder: string }
      const chosen = history.filter((item) => body.record_ids.includes(item.id))
      return json({ files: chosen.map((item) => `${body.folder}\\${exportName(item)}`) })
    }),
  ),

  http.post(
    mockUrl('/v1/history/:id/export'),
    guarded(() => json({ ok: true })),
  ),

  http.post(
    mockUrl('/v1/batch/parse'),
    guarded(async ({ request }) => {
      const items = parseItems((await request.json()) as ParseRequest)
      return json({ items, valid: items.length > 0 && !items.some((item) => item.problem) })
    }),
  ),

  http.post(
    mockUrl('/v1/generation/batch'),
    guarded(async ({ request }) => {
      if (task) return error(409, 'api.busy')
      const body = (await request.json()) as {
        lora_model_id: string | null
        settings: GenerationSettings
        items: BatchItem[]
      }
      const count = body.items.length
      const batch = `batch-${tasks + 1}`
      const records: HistoryRecord[] = []
      const id = run('batch', count * 100, (current, step) => {
        // Each item takes ten ticks of a hundred steps.
        const done = step * 10
        if (done % 100 === 0) {
          const index = done / 100 - 1
          const record = {
            ...newRecord(
              `${batch}-${String(index + 1).padStart(3, '0')}`,
              body.lora_model_id,
              { ...body.settings, num_candidates: 1 },
              body.items[index]!.text,
              2 + index,
              new Date(),
            ),
            batch: { id: batch, index: index + 1, count, file_name: body.items[index]!.file_name },
          }
          records.push(record)
          history = [record, ...history]
        }
        if (done < count * 100) {
          return emit(current, 'progress', { step: done, total: count * 100 })
        }
        finish(current, 'result', { result: { batch, records, count } })
      })
      return json({ task_id: id })
    }),
  ),
]
