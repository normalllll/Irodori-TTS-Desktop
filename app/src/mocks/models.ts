import { http, HttpResponse, type HttpHandler } from 'msw'
import type {
  Material,
  Project,
  ProjectSummary,
  TaskView,
  UnavailableProject,
  UnlistedProject,
} from '@/api/projects'
import type { Run, TrainValues } from '@/api/training'
import type { ModelGroups } from '@/api/modelGroups'
import type { LoraModel } from '@/api/loraModels'
import { emitTaskEvent } from '@/api/taskEvents'
import type { TaskEvent } from '@/api/types'
import { useTaskStore } from '@/stores/tasks'
import { mockWav } from './audio'
import { mockUrl, refusal } from './http'
import { mockComputeReady, mockTranscription } from './start'

/**
 * The models page's backend: projects with their recordings, preprocessing, training runs and
 * imported models. Tasks report through the same event path as the backend's `/events`.
 */

const LINES = [
  'えっ、今日って雨降るの？傘持ってきてないよ。',
  '[shy, breathy]えっと…その、[chuckle]一緒に帰ってもいい？',
  'ふふっ、やっぱりそう言うと思った。',
  '明日の待ち合わせ、駅前の本屋さんでいいかな。',
  'ねえ、聞いてる？さっきからずっと上の空だよ。',
  'あー、もう！なんでこういう時に限って電車遅れるの！',
  'うん、大丈夫。ちょっと疲れただけだから。',
  'このケーキ、半分こしよっか。',
  '…ありがとう。本当に、嬉しかった。',
  'じゃあ、また明日ね。おやすみ。',
  '見て見て、虹出てるよ！',
  'そういえば、この前貸した本、もう読んだ？',
  '寒くなってきたね。そろそろコート出さなきゃ。',
  'ごめん、ちょっと遅れる。先に入ってて。',
]

const READING = [
  '大丈夫だよ。ゆっくりでいいから、話してみて。',
  '春の朝は、まだ少し冷たい風が吹いていました。',
  '駅の向こうに、小さな公園があります。',
  'その日、彼女は初めて自分の声を好きになった。',
  '窓の外では、雨が静かに降り続いている。',
  '本日はご来場いただき、誠にありがとうございます。',
]

type MockProject = Project

interface MockTask extends TaskView {
  log: string[]
}

const now = () => new Date().toISOString()
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

function materials(prefix: string, lines: string[], count: number, start = 0): Material[] {
  return Array.from({ length: count }, (_, index) => {
    const number = start + index + 1
    const text = lines[(start + index) % lines.length] as string
    return {
      id: `${prefix}-${number}`,
      file_name: `${prefix}_${String(number).padStart(4, '0')}.wav`,
      path: `recordings/${prefix}_${String(number).padStart(4, '0')}.wav`,
      text,
      style_captions: [],
      included: true,
      duration: Math.round((1.8 + ((number * 37) % 50) / 10) * 10) / 10,
      error: null,
      needs_review: false,
      not_japanese: false,
      sha256: `${prefix}-${number}-audio`,
      transcribing: false,
      edited: false,
      protected: false,
    }
  })
}

/** The recordings here were cut with splitting on: importing without it replaces them, and the
 * ones people edited go only when the request names them. */
function removesEdited(project: MockProject, split?: boolean, agreed: string[] = []) {
  const edited = project.materials.filter((item) => item.protected).map((item) => item.id)
  if (split !== false || edited.every((id) => agreed.includes(id))) return null
  return HttpResponse.json(
    {
      error: { key: 'asr.removes_edited_recordings', params: { count: edited.length } },
      removes_edited: edited,
    },
    { status: 409 },
  )
}

/** A recording's outline as the backend sends it: 200 (min, max) int8 pairs in base64, a few
 * syllable-like swells whose shape depends on the id. */
function mockPeaks(item: Material): string {
  const seed = [...item.id].reduce((sum, char) => sum + char.charCodeAt(0), 0)
  const bytes = new Uint8Array(400)
  for (let i = 0; i < 200; i += 1) {
    const swell = Math.abs(Math.sin((i / 200) * Math.PI * (3 + (seed % 4)) + seed))
    const edge = Math.min(1, i / 12, (199 - i) / 12)
    const value = Math.round(
      118 * swell * edge * (0.55 + 0.45 * Math.abs(Math.sin(i * 0.9 + seed))),
    )
    bytes[2 * i] = -value & 0xff
    bytes[2 * i + 1] = value
  }
  return btoa(String.fromCharCode(...bytes))
}

function train(values: TrainValues = {}): TrainValues {
  return {
    max_steps: 4000,
    learning_rate: 1e-4,
    batch_size: 1,
    gradient_accumulation_steps: 1,
    lora_r: 16,
    lora_alpha: 32,
    gradient_checkpointing: true,
    length_bucket_enabled: false,
    save_every: 500,
    valid_every: 0,
    warmup_steps: 200,
    seed: 0,
    precision: 'bf16',
    ...values,
  }
}

function seedProjects(): MockProject[] {
  const yui = materials('yui', LINES, 86)
  yui[1]!.style_captions = ['Shy, asking quietly', 'Hesitant and playful']
  for (const index of [2, 5, 8]) yui[index]!.needs_review = true
  // Two transcripts a person corrected, and one from before that was recorded.
  for (const index of [0, 1]) Object.assign(yui[index]!, { edited: true, protected: true })
  Object.assign(yui[3]!, { edited: null, protected: true })
  yui[2]!.check_text = 'ふふ、やっぱりそう言うと思ったよ。'
  yui[8]!.check_text = 'ありがとう。本当に嬉しかった。'
  // A line in another language: the transcription heard it and flagged it.
  yui[5]!.not_japanese = true

  const mio = materials('mio', READING, 18)

  const aoi = materials('aoi', LINES, 12)
  aoi[3]!.error = { key: 'api.text', params: { text: 'The file is not a readable audio file.' } }
  aoi[7]!.text = ''

  return [
    {
      id: 'p-yui',
      name: 'yui · Conversation',
      root: 'C:\\Irodori\\projects\\yui',
      created: daysAgo(3),
      revision: 12,
      voice_captions: ['Woman in her twenties with a bright, slightly nasal voice'],
      materials: yui,
      initialization: { id: 'init-yui', status: 'completed', count: 86, created: daysAgo(1) },
      initialized: true,
      busy: false,
    },
    {
      id: 'p-sora',
      name: 'sora_announcer_highquality_2026_final_version',
      root: 'C:\\Irodori\\projects\\sora_announcer_highquality_2026_final_version',
      created: daysAgo(30),
      revision: 4,
      voice_captions: ['落ち着いた男性アナウンサーの声'],
      materials: materials('sora', READING, 40),
      initialization: { id: 'init-sora', status: 'completed', count: 40, created: daysAgo(29) },
      initialized: true,
      busy: false,
    },
    {
      id: 'p-haru',
      name: 'haru · Narration',
      root: 'C:\\Irodori\\projects\\haru',
      created: daysAgo(9),
      revision: 7,
      voice_captions: ['柔らかい声の若い女性'],
      materials: materials('haru', READING, 430),
      initialization: { id: 'init-haru', status: 'completed', count: 430, created: daysAgo(8) },
      initialized: true,
      busy: true,
    },
    {
      id: 'p-mio',
      name: 'mio · Support',
      root: 'C:\\Irodori\\projects\\mio',
      created: daysAgo(2),
      revision: 3,
      voice_captions: ['落ち着いた丁寧な女性の声'],
      materials: mio,
      initialization: null,
      last_attempt: {
        status: 'failed',
        error: {
          key: 'api.text',
          params: { text: 'mio_0007.wav: Audio file could not be decoded (invalid data found).' },
        },
        phase: 'encode',
        item: 'mio-7',
        items: [],
        created: daysAgo(1),
      },
      initialized: false,
      busy: false,
    },
    {
      id: 'p-aoi',
      name: 'aoi · Game dialogue',
      root: 'C:\\Irodori\\projects\\aoi',
      created: daysAgo(1),
      revision: 2,
      voice_captions: [],
      materials: aoi,
      initialization: null,
      initialized: false,
      busy: false,
    },
    {
      id: 'p-new',
      name: 'kotone',
      root: 'C:\\Irodori\\projects\\kotone',
      created: now(),
      revision: 0,
      voice_captions: [],
      materials: [],
      initialization: null,
      initialized: false,
      busy: false,
    },
    {
      id: 'p-natsu',
      name: 'natsu · Legacy',
      root: 'C:\\Irodori\\projects\\natsu',
      created: daysAgo(60),
      revision: 2,
      voice_captions: [],
      materials: materials('natsu', READING, 24),
      initialization: { id: 'init-natsu', status: 'completed', count: 24, created: daysAgo(59) },
      initialized: true,
      busy: false,
    },
  ]
}

interface MockRun extends Run {
  checkpoints: { step: number; sample: boolean }[]
  points: [number, number][]
  config: { train: TrainValues }
}

function lossAt(step: number, seed = 0) {
  const base = 0.41 + 0.21 * Math.exp(-step / 900)
  return base + 0.03 * Math.sin(step * 0.023 + seed) * Math.cos(step * 0.007)
}

function curve(until: number, every = 20, seed = 0): [number, number][] {
  const points: [number, number][] = []
  for (let step = every; step <= until; step += every) points.push([step, lossAt(step, seed)])
  return points
}

function seedRuns(): MockRun[] {
  const run = (
    project: string,
    id: string,
    name: string,
    status: string,
    step: number,
    values: TrainValues,
    created: string,
  ): MockRun => {
    const every = values.save_every ?? 500
    const checkpoints = Array.from({ length: Math.floor(step / every) }, (_, index) => ({
      step: (index + 1) * every,
      sample: true,
    }))
    return {
      id,
      name,
      created,
      status,
      step,
      checkpoint: checkpoints.length ? `runs/${id}/checkpoints/step-${step}` : null,
      run_root: `C:\\Irodori\\projects\\${project}\\runs\\${id}`,
      project_id: `p-${project}`,
      max_steps: values.max_steps,
      training: false,
      can_extend: status === 'completed',
      base_id: 'v5-small',
      base: { name: 'v5 Small' },
      config: { train: train(values) },
      checkpoints,
      points: curve(step, 20, id.length),
    }
  }
  return [
    run(
      'sora',
      'r-sora-1',
      'sora_announcer_highquality_2026_final_version',
      'completed',
      4000,
      train(),
      daysAgo(28),
    ),
    run('haru', 'r-haru-1', 'Run 1', 'completed', 2000, train({ max_steps: 2000 }), daysAgo(8)),
    run('haru', 'r-haru-2', 'Run 2', 'stopped', 1500, train({ max_steps: 3000 }), daysAgo(5)),
    {
      ...run('haru', 'r-haru-3', 'Run 3', 'running', 2480, train(), daysAgo(0)),
      training: true,
    },
    // Trained before runs recorded their base model, so no installed base can run it.
    {
      ...run('natsu', 'r-natsu-1', 'Original', 'completed', 1000, train(), daysAgo(58)),
      can_extend: false,
      base_id: null,
      base: undefined,
      base_problem: { key: 'base_models.base_not_recorded', params: {} },
    },
  ]
}

function seedLoraModels(): LoraModel[] {
  return [
    {
      id: 'kaede-narration',
      source: 'imported',
      name: 'kaede-narration',
      created: daysAgo(40),
      step: 3000,
      project_name: null,
      state: 'available',
      base_id: 'v5-small',
      base_name: 'v5 Small',
      preview: 'C:\\Irodori\\lora_models\\kaede-narration\\preview.wav',
      parameters: { lora_r: 16, learning_rate: 1e-4, batch_size: 2, precision: 'bf16' },
      preview_text: 'こんにちは。今日はとてもいい天気ですね。',
    },
  ]
}

const seedUnavailable = (): UnavailableProject[] => [
  {
    location: 'D:\\Voices\\rin',
    root: 'D:\\Voices\\rin',
    // Listed by a version that did not note which project it was.
    id: null,
    name: 'rin · Audiobook',
    reason: 'missing',
    error: null,
  },
]

const seedUnlisted = (): UnlistedProject[] => [
  { id: 'p-hina', name: 'hina · Test lines', root: 'C:\\Irodori\\projects\\hina' },
]

let projects = seedProjects()
let unavailable = seedUnavailable()
let unlisted = seedUnlisted()
let runs = seedRuns()
let loraModels = seedLoraModels()
let groups: ModelGroups = { groups: [], members: {} }
const tasks = new Map<string, MockTask>()
let taskNumber = 0
let groupNumber = 0

/** Returns the mock data to its first state; tests call it between cases. */
export function resetModelsMock(): void {
  for (const timer of timers) clearInterval(timer)
  timers.clear()
  projects = seedProjects()
  unavailable = seedUnavailable()
  unlisted = seedUnlisted()
  runs = seedRuns()
  loraModels = seedLoraModels()
  groups = { groups: [], members: {} }
  tasks.clear()
  taskNumber = 0
  startSeededTraining()
}

const timers = new Set<ReturnType<typeof setInterval>>()

function emit(event: TaskEvent): void {
  const task = tasks.get(event.task_id)
  if (task) {
    for (const field of ['step', 'total', 'phase', 'item', 'loss'] as const) {
      if (event[field] !== undefined) (task as Record<string, unknown>)[field] = event[field]
    }
    task.progress = task.total ? Math.min(task.step / task.total, 1) : 0
    task.log.push(`[${new Date().toLocaleTimeString()}] ${event.event} ${JSON.stringify(event)}`)
  }
  // The page receives the event as from `/events`.
  useTaskStore.getState().apply(event)
  emitTaskEvent(event)
}

function newTask(kind: string, project: MockProject | undefined, extra: Partial<TaskView> = {}) {
  taskNumber += 1
  const task: MockTask = {
    id: `models-task-${taskNumber}`,
    kind,
    status: 'running',
    created: now(),
    step: 0,
    total: 0,
    progress: 0,
    message: '',
    project: project?.root ?? null,
    run: null,
    continuing: false,
    log: [],
    ...extra,
  }
  tasks.set(task.id, task)
  if (project) project.busy = true
  queueMicrotask(() => emit({ task_id: task.id, kind, event: 'queued', status: 'queued' }))
  return task
}

function finish(task: MockTask, event: TaskEvent, status: string) {
  task.status = status
  task.ended = now()
  const project = projects.find((item) => item.root === task.project)
  if (project)
    project.busy = [...tasks.values()].some(
      (other) => other !== task && other.project === project.root && !other.ended,
    )
  emit(event)
}

/** Runs `steps` one after another on a timer, as a worker reports its stages. */
function schedule(steps: (() => boolean | void)[], interval = 450) {
  let index = 0
  const timer = setInterval(() => {
    const step = steps[index]
    if (!step || step() === true) {
      clearInterval(timer)
      timers.delete(timer)
      return
    }
    index += 1
  }, interval)
  timers.add(timer)
}

// Training.

function trainingTask(run: MockRun, project: MockProject, resume = false) {
  const task = newTask('train', project, {
    run: run.run_root,
    total: run.max_steps ?? 0,
    step: run.step,
  })
  run.training = true
  run.status = 'running'
  const tick = setInterval(() => {
    if (task.status === 'stop_requested') {
      clearInterval(tick)
      timers.delete(tick)
      emit({ task_id: task.id, kind: 'train', event: 'saving', step: run.step })
      run.checkpoints.push({ step: run.step, sample: false })
      run.checkpoint = `runs/${run.id}/checkpoints/step-${run.step}`
      run.status = 'stopped'
      run.training = false
      emit({ task_id: task.id, kind: 'train', event: 'stopped', step: run.step })
      finish(
        task,
        { task_id: task.id, kind: 'train', event: 'result', result: { status: 'stopped' } },
        'stopped',
      )
      return
    }
    const total = run.max_steps ?? 4000
    run.step = Math.min(total, run.step + 20)
    const loss = lossAt(run.step, run.id.length)
    run.points.push([run.step, loss])
    emit({
      task_id: task.id,
      kind: 'train',
      event: 'progress',
      step: run.step,
      total,
      loss,
      lr: run.config.train.learning_rate,
      samples_per_second: 2.6,
    })
    const every = run.config.train.save_every ?? 500
    if (run.step % every === 0 || run.step === total) {
      emit({ task_id: task.id, kind: 'train', event: 'saving', step: run.step })
      run.checkpoints.push({ step: run.step, sample: true })
      run.checkpoint = `runs/${run.id}/checkpoints/step-${run.step}`
      emit({ task_id: task.id, kind: 'train', event: 'saved', step: run.step })
    }
    if (run.step >= total) {
      clearInterval(tick)
      timers.delete(tick)
      run.status = 'completed'
      run.training = false
      run.can_extend = true
      finish(
        task,
        { task_id: task.id, kind: 'train', event: 'result', result: { status: 'completed' } },
        'completed',
      )
    }
  }, 700)
  timers.add(tick)
  if (!resume)
    queueMicrotask(() =>
      emit({
        task_id: task.id,
        kind: 'train',
        event: 'running',
        step: run.step,
        total: task.total,
      }),
    )
  return task
}

/** The training the mock app starts with. It reports to the page's task store from then on, so
 * importing the handlers alone, as tests do, does not start it. */
export function startSeededTraining(): void {
  const run = runs.find((item) => item.training)
  const project = projects.find((item) => item.id === run?.project_id)
  if (run && project) trainingTask(run, project, true)
}

// Preprocessing.

function materialIssues(project: MockProject) {
  const issues: { material_id: string | null; file_name: string | null; reason: unknown }[] = []
  for (const item of project.materials.filter((m) => m.included)) {
    if (item.error)
      issues.push({ material_id: item.id, file_name: item.file_name, reason: item.error })
    else if (!item.text.trim()) {
      issues.push({
        material_id: item.id,
        file_name: item.file_name,
        reason: { key: 'api.text', params: { text: 'The transcript is empty.' } },
      })
    }
  }
  if (!project.voice_captions.length && project.id === 'p-aoi') {
    issues.push({
      material_id: null,
      file_name: null,
      reason: { key: 'api.text', params: { text: 'Describe the speaker’s voice first.' } },
    })
  }
  return issues
}

function preprocess(project: MockProject, after?: { name: string; values: TrainValues }) {
  const included = project.materials.filter((item) => item.included)
  const task = newTask('initialize', project, { total: included.length })
  const id = task.id
  const event = (name: string, fields: Record<string, unknown> = {}) =>
    emit({ task_id: id, kind: 'initialize', event: name, ...fields })
  const fail = (phase: string, message: unknown, item?: string | null) => {
    project.last_attempt = {
      status: 'failed',
      error: message as never,
      phase,
      item,
      items: [],
      created: now(),
    }
    finish(
      task,
      { task_id: id, kind: 'initialize', event: 'error', message, phase, item },
      'failed',
    )
    return true
  }
  const steps: (() => boolean | void)[] = [
    () => event('stage', { phase: 'check', message: { key: 'worker.checking_recordings' } }),
    () => {
      const issues = materialIssues(project)
      if (issues.length) return fail('check', { key: 'materials.preprocess_blocked', params: {} })
      event('progress', {
        phase: 'encode',
        step: 0,
        total: included.length,
        item: included[0]?.file_name,
      })
    },
  ]
  // A file that passes the check but cannot be decoded stops the encoding at its turn.
  const broken = included.findIndex((item) => item.id === 'mio-7')
  for (let index = 1; index <= included.length; index += 4) {
    steps.push(() => {
      const step = Math.min(index + 3, included.length)
      if (broken >= 0 && step > broken) {
        const item = included[broken]!
        const reason = `${item.file_name}: Audio file could not be decoded (invalid data found).`
        return fail('encode', { key: 'api.text', params: { text: reason } }, item.id)
      }
      event('progress', {
        phase: 'encode',
        step,
        total: included.length,
        item: included[step - 1]?.file_name,
      })
    })
  }
  steps.push(
    () => event('stage', { phase: 'write', message: { key: 'worker.writing_manifest' } }),
    () => {
      project.initialization = {
        id: `init-${id}`,
        status: 'completed',
        count: included.length,
        created: now(),
      }
      project.initialized = true
      project.last_attempt = null
      task.continuing = !!after
      finish(
        task,
        { task_id: id, kind: 'initialize', event: 'result', result: { status: 'completed' } },
        'completed',
      )
      return !after
    },
    // Creating the run takes a moment, in which the backend starts nothing else.
    () => {},
    () => {
      task.continuing = false
      if (after) startRun(project, after.name, after.values)
      return true
    },
  )
  schedule(steps, 350)
  return task
}

function startRun(project: MockProject, name: string, values: TrainValues) {
  const id = `r-${project.id}-${runs.length + 1}`
  const run: MockRun = {
    id,
    name,
    created: now(),
    status: 'preparing',
    step: 0,
    checkpoint: null,
    run_root: `${project.root}\\runs\\${id}`,
    project_id: project.id,
    max_steps: values.max_steps,
    training: false,
    can_extend: false,
    base_id: 'v5-small',
    base: { name: 'v5 Small' },
    config: { train: train(values) },
    checkpoints: [],
    points: [],
  }
  runs.push(run)
  return { run, task: trainingTask(run, project) }
}

// Views.

function taskView(task: MockTask): TaskView {
  const view: Partial<MockTask> = { ...task }
  delete view.log
  return view as TaskView
}

function summary(project: MockProject): ProjectSummary {
  const included = project.materials.filter((item) => item.included)
  return {
    id: project.id,
    name: project.name,
    root: project.root,
    created: project.created,
    count: project.materials.length,
    included: included.length,
    duration: included.reduce((sum, item) => sum + (item.duration ?? 0), 0),
    needs_review: project.materials.filter((item) => item.needs_review).length,
    initialized: project.initialized,
    busy: project.busy,
    avatar: project.avatar ?? null,
    updated: runs
      .filter((run) => run.project_id === project.id)
      .reduce((latest, run) => (run.created > latest ? run.created : latest), project.created),
  }
}

const projectList = () => ({ projects: projects.map(summary), unavailable, unlisted })

function runView(run: MockRun): Run {
  const view: Partial<MockRun> = { ...run }
  delete view.checkpoints
  delete view.points
  return view as Run
}

function trainedLoraModels(): LoraModel[] {
  return runs
    .filter((run) => run.checkpoint)
    .map((run) => {
      const project = projects.find((item) => item.id === run.project_id)
      return {
        id: run.id,
        source: 'trained',
        name: run.name,
        created: run.created,
        step: run.step,
        project_id: run.project_id,
        project_name: project?.name ?? null,
        run_root: run.run_root,
        state: run.status === 'completed' ? 'completed' : 'intermediate',
        base_id: run.base_id,
        base_name: run.base_id ? 'v5 Small' : null,
        base_problem: run.base_problem,
        avatar: project?.avatar ?? null,
      }
    })
}

/** The pictures set in this session, by owner (`project:<id>` or `lora:<id>`): the crop of
 * the mock picture each keeps. */
const avatars = new Map<string, { left: number; top: number; width: number; height: number }>()

/** A picture to crop from: drawn, since the mock has no files to read. */
async function mockPicture(crop?: { left: number; top: number; width: number; height: number }) {
  const width = 800
  const height = 520
  const side = crop ? 256 : 0
  const canvas = new OffscreenCanvas(crop ? side : width, crop ? side : height)
  const context = canvas.getContext('2d')!
  if (crop) {
    context.scale(side / (crop.width * width), side / (crop.height * height))
    context.translate(-crop.left * width, -crop.top * height)
  }
  const sky = context.createLinearGradient(0, 0, 0, height)
  sky.addColorStop(0, '#f0819a')
  sky.addColorStop(1, '#27b7ed')
  context.fillStyle = sky
  context.fillRect(0, 0, width, height)
  context.fillStyle = '#fff6e8'
  context.beginPath()
  context.arc(400, 250, 150, 0, Math.PI * 2)
  context.fill()
  context.fillStyle = '#3a2a30'
  for (const x of [345, 455]) {
    context.beginPath()
    context.arc(x, 230, 18, 0, Math.PI * 2)
    context.fill()
  }
  context.lineWidth = 10
  context.strokeStyle = '#3a2a30'
  context.beginPath()
  context.arc(400, 290, 55, 0.15 * Math.PI, 0.85 * Math.PI)
  context.stroke()
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return new HttpResponse(blob, { headers: { 'Content-Type': 'image/png' } })
}

function avatarOwner(kind: string, id: unknown) {
  if (kind === 'project') {
    const project = findProject(id)
    return project
      ? { key: `project:${project.id}`, set: (v: string | null) => (project.avatar = v) }
      : null
  }
  const loraModel = loraModels.find((item) => item.id === id)
  return loraModel
    ? { key: `lora:${loraModel.id}`, set: (v: string | null) => (loraModel.avatar = v) }
    : null
}

/** The picture of a trained model is its project's. */
function avatarKey(kind: string, id: unknown): string | null {
  if (kind === 'project') return `project:${String(id)}`
  const run = trainedLoraModels().find((item) => item.id === id)
  return run ? `project:${run.project_id}` : `lora:${String(id)}`
}

const avatarHandlers = (kind: 'project' | 'lora_model', base: string): HttpHandler[] => [
  http.get(
    mockUrl(`${base}/:id/avatar`),
    guarded(async ({ params }) => {
      const crop = avatars.get(avatarKey(kind, params.id) ?? '')
      return crop ? mockPicture(crop) : error(404, 'avatars.no_avatar')
    }),
  ),
  http.put(
    mockUrl(`${base}/:id/avatar`),
    guarded(async ({ params, request }) => {
      const owner = avatarOwner(kind, params.id)
      if (!owner) return error(kind === 'project' ? 404 : 409, 'api.not_an_imported_lora_model')
      const body = (await request.json()) as {
        left: number
        top: number
        width: number
        height: number
      }
      avatars.set(owner.key, body)
      const version = String(Date.now())
      owner.set(version)
      return json({ avatar: version })
    }),
  ),
  http.delete(
    mockUrl(`${base}/:id/avatar`),
    guarded(({ params }) => {
      const owner = avatarOwner(kind, params.id)
      if (!owner) return error(409, 'api.not_an_imported_lora_model')
      avatars.delete(owner.key)
      owner.set(null)
      return json({ avatar: null })
    }),
  ),
]

const json = <T>(value: T, init?: ResponseInit) => HttpResponse.json(value as never, init)
const error = (status: number, key: string, params: Record<string, unknown> = {}) =>
  HttpResponse.json({ error: { key, params } }, { status })
const wav = (seconds: number, freq = 440) =>
  new HttpResponse(mockWav(seconds, freq), { headers: { 'Content-Type': 'audio/wav' } })

function findProject(id: unknown) {
  return projects.find((item) => item.id === id)
}

function findRun(projectId: unknown, runId: unknown) {
  return runs.find((item) => item.project_id === projectId && item.id === runId)
}

type Resolver = Parameters<typeof http.get>[1]

/** Refuses requests without the token before `resolver` sees them. */
const guarded =
  (resolver: Resolver): Resolver =>
  (info) =>
    refusal(info.request) ?? resolver(info)

const busy = (project: MockProject) =>
  project.busy ? error(400, 'asr.wait_for_the_running_task') : undefined

export const modelsHandlers: HttpHandler[] = [
  http.post(
    mockUrl('/v1/images/preview'),
    guarded(() => mockPicture()),
  ),
  ...avatarHandlers('project', '/v1/projects'),
  ...avatarHandlers('lora_model', '/v1/lora-models'),

  http.get(
    mockUrl('/v1/projects'),
    guarded(() => json(projectList())),
  ),

  http.post(
    mockUrl('/v1/projects/unavailable/relocate'),
    guarded(async ({ request }) => {
      const { location, folder, confirmed } = (await request.json()) as {
        location: string
        folder: string
        confirmed?: boolean
      }
      const found = unavailable.find((item) => item.location === location)
      if (!found) return error(400, 'storage.project_not_listed')
      if (!found.id && !confirmed) {
        return HttpResponse.json(
          {
            error: {
              key: 'storage.project_name_differs',
              params: { name: 'Folder', expected: found.name },
            },
            unconfirmed: true,
          },
          { status: 409 },
        )
      }
      unavailable = unavailable.filter((item) => item !== found)
      const project: MockProject = {
        ...seedProjects()[3]!,
        id: found.id ?? 'p-found',
        name: found.name,
        root: folder,
      }
      projects.push(project)
      return json(project)
    }),
  ),

  http.post(
    mockUrl('/v1/projects/unavailable/remove'),
    guarded(async ({ request }) => {
      const { location } = (await request.json()) as { location: string }
      unavailable = unavailable.filter((item) => item.location !== location)
      return json({ ok: true })
    }),
  ),

  http.post(
    mockUrl('/v1/projects/unlisted/ignore'),
    guarded(async ({ request }) => {
      const { ids } = (await request.json()) as { ids: string[] }
      unlisted = unlisted.filter((item) => !ids.includes(item.id))
      return json({ ok: true })
    }),
  ),

  http.post(
    mockUrl('/v1/projects'),
    guarded(async ({ request }) => {
      const { name } = (await request.json()) as { name: string }
      if (!name.trim()) return error(400, 'storage.enter_a_project_name')
      const project: MockProject = {
        id: `p-${Date.now().toString(36)}`,
        name: name.trim(),
        root: `C:\\Irodori\\projects\\${name.trim()}`,
        created: now(),
        revision: 0,
        voice_captions: [],
        materials: [],
        initialization: null,
        initialized: false,
        busy: false,
      }
      projects.push(project)
      return json(project)
    }),
  ),

  http.post(
    mockUrl('/v1/projects/open'),
    guarded(async ({ request }) => {
      const { folder } = (await request.json()) as { folder: string }
      const found = unlisted.find((item) => item.root === folder)
      if (found) {
        unlisted = unlisted.filter((item) => item !== found)
        projects.push({ ...seedProjects()[4]!, ...found })
      }
      return json(projectList())
    }),
  ),

  http.post(
    mockUrl('/v1/projects/import'),
    guarded(() => {
      const project: MockProject = {
        ...seedProjects()[1]!,
        id: `p-import-${Date.now().toString(36)}`,
        name: 'imported project',
      }
      projects.push(project)
      return json(project)
    }),
  ),

  http.get(
    mockUrl('/v1/projects/:id'),
    guarded(({ params }) => {
      const project = findProject(params.id)
      return project ? json(project) : error(404, 'api.unknown_project')
    }),
  ),

  http.patch(
    mockUrl('/v1/projects/:id'),
    guarded(async ({ params, request }) => {
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      const { name } = (await request.json()) as { name: string }
      if (!name.trim()) return error(400, 'storage.enter_a_project_name')
      project.name = name.trim()
      return json(project)
    }),
  ),

  http.delete(
    mockUrl('/v1/projects/:id'),
    guarded(({ params }) => {
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      if (project.busy) return error(400, 'asr.wait_for_the_running_task')
      projects = projects.filter((item) => item !== project)
      runs = runs.filter((run) => run.project_id !== project.id)
      return json({ ok: true })
    }),
  ),

  http.post(
    mockUrl('/v1/projects/:id/export'),
    guarded(() => json({ ok: true })),
  ),

  http.post(
    mockUrl('/v1/projects/:id/materials/import'),
    guarded(async ({ params, request }) => {
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      const refused = busy(project)
      if (refused) return refused
      const { csv } = (await request.json()) as { folder: string; csv?: string | null }
      const prefix = project.id.replace(/^p-/, '')
      const added = materials(prefix, LINES, 4, project.materials.length).map((item) => ({
        ...item,
        id: `${item.id}-${Date.now().toString(36)}`,
        needs_review: !csv,
      }))
      project.materials.push(...added)
      project.revision += 1
      project.initialized = false
      return json({ ...project, imported: added })
    }),
  ),

  http.patch(
    mockUrl('/v1/projects/:id/materials/:material'),
    guarded(async ({ params, request }) => {
      const project = findProject(params.id)
      const item = project?.materials.find((m) => m.id === params.material)
      if (!project || !item) return error(404, 'api.unknown_material')
      const refused = busy(project)
      if (refused) return refused
      const edit = (await request.json()) as Partial<Material> & { reviewed?: boolean }
      if (edit.reviewed || (typeof edit.text === 'string' && edit.text !== item.text))
        Object.assign(item, { edited: true, protected: true })
      if (typeof edit.text === 'string') item.text = edit.text
      if (Array.isArray(edit.style_captions)) item.style_captions = edit.style_captions
      if (typeof edit.included === 'boolean') item.included = edit.included
      if (edit.reviewed) {
        item.needs_review = false
        item.not_japanese = false
      }
      project.revision += 1
      project.initialized = false
      return json(item)
    }),
  ),

  http.post(
    mockUrl('/v1/projects/:id/materials/remove'),
    guarded(async ({ params, request }) => {
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      const { ids } = (await request.json()) as { ids: string[] }
      const before = project.materials.length
      project.materials = project.materials.filter((item) => !ids.includes(item.id))
      project.initialized = false
      return json({ count: before - project.materials.length })
    }),
  ),

  http.post(
    mockUrl('/v1/projects/:id/materials/reviewed'),
    guarded(async ({ params, request }) => {
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      const { ids } = (await request.json()) as { ids: string[] }
      for (const item of project.materials) {
        if (!ids.includes(item.id)) continue
        item.needs_review = false
        item.not_japanese = false
        item.edited = true
        item.protected = true
      }
      return json({ count: ids.length })
    }),
  ),

  http.post(
    mockUrl('/v1/projects/:id/materials/adopt-check'),
    guarded(async ({ params, request }) => {
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      const { ids } = (await request.json()) as { ids: string[] }
      const items = project.materials.filter((item) => ids.includes(item.id) && item.check_text)
      for (const item of items)
        Object.assign(item, {
          text: item.check_text,
          check_text: null,
          needs_review: false,
          edited: true,
          protected: true,
        })
      if (items.length) project.initialized = false
      return json({ count: items.length })
    }),
  ),

  http.post(
    mockUrl('/v1/projects/:id/materials/included'),
    guarded(async ({ params, request }) => {
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      const { ids, included } = (await request.json()) as { ids: string[]; included: boolean }
      const items = project.materials.filter(
        (item) => ids.includes(item.id) && item.included !== included && !(included && item.error),
      )
      for (const item of items) item.included = included
      if (items.length) project.initialized = false
      return json({ count: items.length })
    }),
  ),

  http.get(
    mockUrl('/v1/projects/:id/materials/:material/audio'),
    guarded(({ params }) => {
      const item = findProject(params.id)?.materials.find((m) => m.id === params.material)
      if (!item) return error(404, 'api.unknown_audio')
      return wav(item.duration ?? 3, 220 + ((item.id.length * 53) % 300))
    }),
  ),

  http.get(
    mockUrl('/v1/projects/:id/peaks'),
    guarded(({ params }) => {
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      return json({
        count: 200,
        peaks: Object.fromEntries(project.materials.map((item) => [item.id, mockPeaks(item)])),
      })
    }),
  ),

  http.put(
    mockUrl('/v1/projects/:id/voice-captions'),
    guarded(async ({ params, request }) => {
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      const { captions } = (await request.json()) as { captions: string[] }
      project.voice_captions = captions.map((caption) => caption.trim()).filter(Boolean)
      project.initialized = false
      return json({ captions: project.voice_captions })
    }),
  ),

  http.get(
    mockUrl('/v1/transcript-template'),
    guarded(
      () =>
        new HttpResponse('file_name,text,style_caption\n', {
          headers: { 'Content-Type': 'text/csv; charset=utf-8' },
        }),
    ),
  ),

  http.post(
    mockUrl('/v1/projects/:id/transcribe'),
    guarded(async ({ params, request }) => {
      if (!mockComputeReady()) return error(400, 'pytorch.needed')
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      const body = (await request.json()) as {
        folder?: string | null
        materials?: string[] | null
        download?: boolean
        replace_edited?: boolean
        split?: boolean
        remove_edited?: string[]
      }
      const refused = body.folder && removesEdited(project, body.split, body.remove_edited)
      if (refused) return refused
      const { needed, check } = mockTranscription()
      if (needed.length && !body.download) {
        return HttpResponse.json(
          {
            error: { key: 'asr.needs_download', params: { names: needed[0]!.title } },
            needs_download: needed,
          },
          { status: 409 },
        )
      }
      if (body.materials && !body.replace_edited) {
        body.materials = body.materials.filter(
          (id) => !project.materials.find((item) => item.id === id)?.protected,
        )
      }
      const task = newTask('transcribe', project, { total: 4 })
      // The recordings are listed (without text) as the task starts, and their text arrives
      // one by one, as the backend's transcription lists and fills them.
      const prefix = project.id.replace(/^p-/, '')
      const added = body.folder
        ? materials(prefix, LINES, 3, project.materials.length).map((item) => ({
            ...item,
            id: `${item.id}-${Date.now().toString(36)}`,
            needs_review: check,
          }))
        : []
      const texts = added.map((item) => item.text)
      project.materials.push(
        ...added.map((item) => ({ ...item, text: '', included: false, transcribing: true })),
      )
      for (const item of project.materials) {
        if (body.materials?.includes(item.id)) item.transcribing = true
      }
      const steps = [1, 2, 3, 4].map((step) => () => {
        const item = project.materials.find((entry) => entry.id === added[step - 1]?.id)
        if (item) item.text = texts[step - 1] ?? ''
        emit({ task_id: task.id, kind: 'transcribe', event: 'progress', step, total: 4 })
      })
      steps.push(() => {
        for (const item of project.materials) {
          if (!item.transcribing) continue
          item.transcribing = false
          item.included = true
          if (body.materials?.includes(item.id)) {
            Object.assign(item, { needs_review: check, edited: false, protected: false })
          }
        }
        project.initialized = false
        finish(
          task,
          {
            task_id: task.id,
            kind: 'transcribe',
            event: 'result',
            result: {
              project: project.root,
              imported: body.materials?.length ?? added.length,
              needs_review: check ? (body.materials?.length ?? added.length) : 0,
              check: check ? 'whisper-large-v3' : null,
              again: !!body.materials,
              unreadable: body.folder ? ['broken/take_07.wav'] : [],
              present: body.folder ? ['take_01.wav', 'take_02.wav'] : [],
            },
          },
          'completed',
        )
      })
      schedule(steps, 300)
      return json({ task_id: task.id })
    }),
  ),

  http.get(
    mockUrl('/v1/projects/:id/material-issues'),
    guarded(({ params }) => {
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      return json({ issues: materialIssues(project) })
    }),
  ),

  http.post(
    mockUrl('/v1/projects/:id/initialize'),
    guarded(async ({ params, request }) => {
      if (!mockComputeReady()) return error(400, 'pytorch.needed')
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      if ([...tasks.values()].some((task) => !task.ended && task.kind !== 'recommend')) {
        return error(409, 'api.busy')
      }
      const body = (await request.json()) as {
        train?: { name: string; values: TrainValues } | null
      }
      const task = preprocess(project, body.train ?? undefined)
      return json({ task_id: task.id })
    }),
  ),

  http.post(
    mockUrl('/v1/projects/:id/recommend'),
    guarded(async ({ params, request }) => {
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      const included = project.materials.filter((item) => item.included).length
      if (!included) return error(400, 'page_models.nothing_included')
      if ([...tasks.values()].some((task) => task.continuing)) return error(409, 'api.busy')
      const { settings } = (await request.json()) as { settings: TrainValues }
      const task = newTask('recommend', undefined)
      schedule(
        [
          () => {
            const values = {
              ...settings,
              max_steps: Math.max(1000, Math.round((included * 40) / 100) * 100),
              batch_size: 1,
              gradient_accumulation_steps: 1,
              gradient_checkpointing: true,
            }
            finish(
              task,
              { task_id: task.id, kind: 'recommend', event: 'result', result: { values } },
              'completed',
            )
            return true
          },
        ],
        600,
      )
      return json({ task_id: task.id })
    }),
  ),

  http.get(
    mockUrl('/v1/projects/:id/runs'),
    guarded(({ params }) =>
      json({ runs: runs.filter((run) => run.project_id === params.id).map(runView) }),
    ),
  ),

  http.post(
    mockUrl('/v1/projects/:id/runs'),
    guarded(async ({ params, request }) => {
      if (!mockComputeReady()) return error(400, 'pytorch.needed')
      const project = findProject(params.id)
      if (!project) return error(404, 'api.unknown_project')
      if (!project.initialized) {
        return error(400, 'training.recordings_need_initialization_go_to_data_initialization')
      }
      if ([...tasks.values()].some((task) => !task.ended && task.kind === 'train')) {
        return error(409, 'api.busy')
      }
      const body = (await request.json()) as { name: string; values: TrainValues }
      const { run, task } = startRun(project, body.name, body.values)
      return json({ run: runView(run), task_id: task.id })
    }),
  ),

  http.get(
    mockUrl('/v1/projects/:id/runs/:run'),
    guarded(({ params }) => {
      const run = findRun(params.id, params.run)
      return run ? json(runView(run)) : error(404, 'api.unknown_run')
    }),
  ),

  http.delete(
    mockUrl('/v1/projects/:id/runs/:run'),
    guarded(({ params }) => {
      const run = findRun(params.id, params.run)
      if (!run) return error(404, 'api.unknown_run')
      if (run.training) return error(400, 'models.compute_process_still_holds_the_files')
      runs = runs.filter((item) => item !== run)
      return json({ ok: true })
    }),
  ),

  http.post(
    mockUrl('/v1/projects/:id/runs/:run/resume'),
    guarded(({ params }) => {
      if (!mockComputeReady()) return error(400, 'pytorch.needed')
      const run = findRun(params.id, params.run)
      const project = findProject(params.id)
      if (!run || !project) return error(404, 'api.unknown_run')
      if ([...tasks.values()].some((task) => !task.ended && task.kind === 'train')) {
        return error(409, 'api.busy')
      }
      return json({ task_id: trainingTask(run, project).id })
    }),
  ),

  http.post(
    mockUrl('/v1/projects/:id/runs/:run/stop'),
    guarded(({ params }) => {
      const run = findRun(params.id, params.run)
      const task = [...tasks.values()].find((item) => item.run === run?.run_root && !item.ended)
      if (!run || !task) return error(409, 'api.not_running')
      task.status = 'stop_requested'
      emit({ task_id: task.id, kind: 'train', event: 'stopping', status: 'stop_requested' })
      return json({ ok: true })
    }),
  ),

  http.get(
    mockUrl('/v1/projects/:id/runs/:run/series'),
    guarded(({ params }) => {
      const run = findRun(params.id, params.run)
      if (!run) return error(404, 'api.unknown_run')
      const own = [...tasks.values()].filter((task) => task.run === run.run_root)
      const views = own.map((task) => ({
        ...taskView(task),
        eta_seconds: task.ended ? null : Math.round(((task.total - task.step) / 20) * 0.7),
      }))
      return json({ points: run.points, elapsed_seconds: run.step * 0.9, tasks: views })
    }),
  ),

  http.get(
    mockUrl('/v1/projects/:id/runs/:run/checkpoints'),
    guarded(({ params }) => {
      const run = findRun(params.id, params.run)
      if (!run) return error(404, 'api.unknown_run')
      const checkpoints = [...run.checkpoints]
        .sort((a, b) => b.step - a.step)
        .map((item) => {
          const path = `${run.run_root}\\checkpoints\\step-${item.step}`
          return {
            step: item.step,
            path,
            name: `step-${item.step}`,
            resumable: true,
            sample: item.sample ? `${run.run_root}\\samples\\step-${item.step}\\sample.wav` : null,
            sample_text: READING[0] as string,
            source: null,
          }
        })
      return json({ checkpoints, can_sample_during_training: true })
    }),
  ),

  http.post(
    mockUrl('/v1/projects/:id/runs/:run/sample'),
    guarded(async ({ params, request }) => {
      if (!mockComputeReady()) return error(400, 'pytorch.needed')
      const run = findRun(params.id, params.run)
      if (!run) return error(404, 'api.unknown_run')
      const { checkpoint } = (await request.json()) as { checkpoint?: string | null }
      const step = Number(/step-(\d+)/.exec(checkpoint ?? '')?.[1] ?? run.step)
      const task = newTask('preview', undefined, { run: run.run_root })
      schedule(
        [
          () => {
            const item = run.checkpoints.find((entry) => entry.step === step)
            if (item) item.sample = true
            finish(
              task,
              {
                task_id: task.id,
                kind: 'preview',
                event: 'result',
                result: { status: 'completed' },
              },
              'completed',
            )
            return true
          },
        ],
        900,
      )
      return json({ task_id: task.id })
    }),
  ),

  http.get(
    mockUrl('/v1/projects/:id/runs/:run/files/*'),
    guarded(({ request }) => {
      const step = Number(/step-(\d+)/.exec(request.url)?.[1] ?? 1000)
      return wav(3.2, 260 + (step % 900) / 3)
    }),
  ),

  http.post(
    mockUrl('/v1/projects/:id/runs/:run/register'),
    guarded(async ({ params, request }) => {
      const run = findRun(params.id, params.run)
      if (!run) return error(404, 'api.unknown_run')
      const { checkpoint, name } = (await request.json()) as { checkpoint: string; name: string }
      const step = Number(/step-(\d+)/.exec(checkpoint)?.[1] ?? run.step)
      const id = `${name.replace(/\s+/g, '-')}-${Date.now().toString(36)}`
      loraModels.push({
        id,
        source: 'imported',
        name,
        created: now(),
        step,
        project_name: findProject(params.id)?.name ?? null,
        state: 'available',
        base_id: 'v5-small',
        base_name: 'v5 Small',
        preview: `${run.run_root}\\samples\\step-${step}\\sample.wav`,
      })
      return json({ lora_model_id: id })
    }),
  ),

  http.get(
    mockUrl('/v1/model-groups'),
    guarded(() => json(groups)),
  ),

  http.put(
    mockUrl('/v1/model-groups/members'),
    guarded(async ({ request }) => {
      const { ids, group } = (await request.json()) as { ids: string[]; group: string | null }
      const members = { ...groups.members }
      for (const id of ids) {
        if (group) members[id] = group
        else delete members[id]
      }
      groups = { ...groups, members }
      return json(groups)
    }),
  ),

  http.post(
    mockUrl('/v1/model-groups'),
    guarded(async ({ request }) => {
      const name = ((await request.json()) as { name: string }).name.trim()
      if (groups.groups.some((item) => item.name.toLowerCase() === name.toLowerCase()))
        return error(400, 'page_models.group_name_taken', { name })
      groupNumber += 1
      const group = { id: `group-${groupNumber}`, name }
      groups = { ...groups, groups: [...groups.groups, group] }
      return json(group)
    }),
  ),

  http.patch(
    mockUrl('/v1/model-groups/:id'),
    guarded(async ({ params, request }) => {
      const { name } = (await request.json()) as { name: string }
      const group = { id: String(params.id), name: name.trim() }
      groups = {
        ...groups,
        groups: groups.groups.map((item) => (item.id === group.id ? group : item)),
      }
      return json(group)
    }),
  ),

  http.delete(
    mockUrl('/v1/model-groups/:id'),
    guarded(({ params }) => {
      groups = {
        groups: groups.groups.filter((item) => item.id !== params.id),
        members: Object.fromEntries(
          Object.entries(groups.members).filter(([, group]) => group !== params.id),
        ),
      }
      return json(groups)
    }),
  ),

  http.get(
    mockUrl('/v1/lora-models'),
    guarded(() => json({ lora_models: [...trainedLoraModels(), ...loraModels] })),
  ),

  http.get(
    mockUrl('/v1/lora-models/:id'),
    guarded(({ params }) => {
      const loraModel = [...trainedLoraModels(), ...loraModels].find(
        (item) => item.id === params.id,
      )
      return loraModel ? json(loraModel) : error(404, 'api.unknown_lora_model')
    }),
  ),

  http.patch(
    mockUrl('/v1/lora-models/:id'),
    guarded(async ({ params, request }) => {
      const loraModel = loraModels.find((item) => item.id === params.id)
      if (!loraModel) return error(404, 'api.unknown_lora_model')
      loraModel.name = ((await request.json()) as { name: string }).name.trim()
      return json(loraModel)
    }),
  ),

  http.delete(
    mockUrl('/v1/lora-models/:id'),
    guarded(({ params }) => {
      const before = loraModels.length
      loraModels = loraModels.filter((item) => item.id !== params.id)
      return before === loraModels.length
        ? error(404, 'api.unknown_lora_model')
        : json({ ok: true })
    }),
  ),

  http.post(
    mockUrl('/v1/lora-models/:id/export'),
    guarded(() => json({ ok: true })),
  ),

  http.post(
    mockUrl('/v1/lora-models/:id/sample'),
    guarded(({ params }) => {
      if (!mockComputeReady()) return error(400, 'pytorch.needed')
      const loraModel = loraModels.find((item) => item.id === params.id)
      if (!loraModel) return error(404, 'api.unknown_lora_model')
      const task = newTask('model_sample', undefined, {
        lora_model_id: loraModel.id,
      } as Partial<TaskView>)
      schedule(
        [
          () => {
            finish(
              task,
              {
                task_id: task.id,
                kind: 'model_sample',
                event: 'result',
                result: { status: 'completed' },
              },
              'completed',
            )
            return true
          },
        ],
        1200,
      )
      return json({ task_id: task.id })
    }),
  ),

  http.get(
    mockUrl('/v1/lora-models/:id/preview'),
    guarded(({ params }) =>
      [...trainedLoraModels(), ...loraModels].some((item) => item.id === params.id)
        ? wav(3, 330)
        : error(404, 'api.unknown_audio'),
    ),
  ),

  http.post(
    mockUrl('/v1/lora-models/import/candidates'),
    guarded(() =>
      json({
        candidates: [
          { folder: 'akane-story', name: 'akane-story', problem: null },
          { folder: 'akane-story/checkpoint_0001000', name: 'akane-story 1000', problem: null },
          {
            folder: 'other-voice',
            name: 'other-voice',
            problem: { key: 'exports.lora_base_model_unknown' },
          },
        ],
      }),
    ),
  ),

  http.post(
    mockUrl('/v1/lora-models/import'),
    guarded(async ({ request }) => {
      const { folder } = (await request.json()) as { folder?: string | null }
      const loraModel: LoraModel = {
        id: `akane-story-${Date.now().toString(36)}-${loraModels.length}`,
        source: 'imported',
        name: folder?.endsWith('1000') ? 'akane-story 1000' : 'akane-story',
        created: now(),
        step: 2500,
        state: 'available',
        base_id: 'v5-small',
        base_name: 'v5 Small',
        preview: 'C:\\Irodori\\lora_models\\akane-story\\preview.wav',
      }
      loraModels.push(loraModel)
      return json(loraModel)
    }),
  ),

  // Tasks of this page; other tasks are left to the next handler.

  http.get(
    mockUrl('/v1/tasks'),
    guarded(() => json({ tasks: [...tasks.values()].map(taskView) })),
  ),

  http.get(
    mockUrl('/v1/tasks/:id/detail'),
    guarded(({ params }) => {
      const task = tasks.get(String(params.id))
      if (!task) return undefined
      return json(taskView(task))
    }),
  ),

  http.get(
    mockUrl('/v1/tasks/:id/log'),
    guarded(({ params }) => {
      const task = tasks.get(String(params.id))
      return task ? json({ text: task.log.join('\n') }) : undefined
    }),
  ),

  http.post(
    mockUrl('/v1/tasks/:id/force-stop'),
    guarded(({ params }) => {
      const task = tasks.get(String(params.id))
      if (!task) return undefined
      task.status = 'stop_requested'
      return json({ ok: true })
    }),
  ),
]
