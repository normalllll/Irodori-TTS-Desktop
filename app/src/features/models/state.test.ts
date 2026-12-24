import { describe, expect, it } from 'bun:test'
import type { LoraModel } from '@/api/loraModels'
import type { Material, Project } from '@/api/projects'
import type { TaskEvent } from '@/api/types'
import { toValues } from './NewRunForm'
import {
  canAdoptCheck,
  cleanCaptions,
  epochHint,
  filterRecordings,
  formatLearningRate,
  mergeLoss,
  preprocessHead,
  preprocessSteps,
  planDrop,
  projectState,
  projectTask,
  recordingStatus,
  reducePreprocess,
  runPhase,
  runTone,
  sameDraft,
  smoothLoss,
  trainedModels,
  uniqueRunName,
  validateRunForm,
  loraModelProblem,
  type PreprocessProgress,
} from './state'

const material = (fields: Partial<Material> = {}): Material => ({
  id: 'm1',
  file_name: 'a.wav',
  path: 'recordings/a.wav',
  text: 'こんにちは',
  style_captions: [],
  included: true,
  duration: 2,
  error: null,
  needs_review: false,
  not_japanese: false,
  transcribing: false,
  protected: false,
  ...fields,
})

const event = (name: string, fields: Record<string, unknown> = {}): TaskEvent => ({
  task_id: 't',
  kind: 'initialize',
  event: name,
  ...fields,
})

describe('taking the text of the check model', () => {
  const heard = (fields: Partial<Material>) =>
    canAdoptCheck(material({ check_text: 'こんばんは', ...fields }))

  it('leaves texts a person wrote, or may have written', () => {
    expect(heard({ edited: false })).toBe(true)
    expect(heard({ edited: null, needs_review: true })).toBe(true)
    expect(heard({ edited: null })).toBe(false)
    expect(heard({ edited: true, needs_review: true })).toBe(false)
    expect(heard({ edited: false, check_text: null })).toBe(false)
  })
})

describe('project status line', () => {
  const project = { count: 86, initialized: true }

  it('prefers the running task', () => {
    expect(projectState(project, { kind: 'train', step: 62, total: 100 }, { step: 4000 })).toEqual({
      kind: 'training',
      percent: 62,
    })
    expect(projectState(project, { kind: 'initialize', step: 0, total: 0 }, undefined).kind).toBe(
      'preprocessing',
    )
    expect(projectState(project, { kind: 'transcribe', step: 0, total: 0 }, undefined).kind).toBe(
      'transcribing',
    )
    // The models a transcription waits for are not a transcription yet.
    for (const kind of ['addon', 'models'])
      expect(projectState(project, { kind, step: 1, total: 9 }, undefined).kind).toBe('downloading')
  })

  it('says trained, ready, untrained or empty without a task', () => {
    expect(projectState(project, undefined, { step: 4000 })).toEqual({
      kind: 'trained',
      step: 4000,
    })
    expect(projectState(project, undefined, { step: 1000, problem: 'older' })).toEqual({
      kind: 'unusable',
      problem: 'older',
    })
    expect(projectState(project, undefined, undefined)).toEqual({ kind: 'ready', count: 86 })
    expect(projectState({ count: 3, initialized: false }, undefined, undefined)).toEqual({
      kind: 'untrained',
      count: 3,
    })
    expect(projectState({ count: 0, initialized: false }, undefined, undefined).kind).toBe('empty')
  })

  it('finds the active task of a project by its folder', () => {
    const tasks = [
      { id: 'a', kind: 'train', status: 'completed', project: 'C:\\p\\yui' },
      { id: 'b', kind: 'train', status: 'running', project: 'C:\\P\\Yui\\' },
    ] as never
    expect(projectTask(tasks, 'C:\\p\\yui')?.id).toBe('b')
    expect(projectTask(tasks, 'C:\\p\\other')).toBeUndefined()
  })
})

describe('trained models', () => {
  const notRecorded = { key: 'base_models.base_not_recorded', params: {} }
  const loraModel = (fields: Partial<LoraModel>): LoraModel => ({
    id: 'v',
    source: 'trained',
    name: 'v',
    created: '',
    state: 'completed',
    project_id: 'p',
    base_id: 'v5-small',
    ...fields,
  })

  it('says why no installed base runs a LoRA model', () => {
    expect(loraModelProblem(loraModel({}))).toBeUndefined()
    expect(loraModelProblem(loraModel({ base_id: null, base_problem: notRecorded }))).toBe('older')
    const missing = { key: 'base_models.needs_catalog_base', params: { name: 'v5 Small' } }
    expect(loraModelProblem(loraModel({ base_id: null, base_problem: missing }))).toBe(
      'base_missing',
    )
  })

  it('counts a project as trained while any of its models can be used', () => {
    const old = loraModel({ step: 1000, base_id: null, base_problem: notRecorded })
    expect(trainedModels([old]).get('p')).toEqual({ step: 1000, problem: 'older' })
    expect(trainedModels([old, loraModel({ step: 500 })]).get('p')).toEqual({
      step: 500,
      problem: undefined,
    })
    expect(trainedModels([loraModel({ step: 500 }), old]).get('p')?.step).toBe(500)
  })
})

describe('the recording form', () => {
  const saved = material({ text: 'こんにちは', style_captions: ['明るく'] })

  it('is unchanged by what saving would not keep', () => {
    expect(sameDraft(saved, material({ ...saved }))).toBe(true)
    expect(sameDraft(saved, { ...saved, text: ' こんにちは\n' })).toBe(true)
    expect(sameDraft(saved, { ...saved, style_captions: ['明るく ', '', '明るく'] })).toBe(true)
    expect(sameDraft({ ...saved, text: 'a\r\nb' }, { ...saved, text: 'a\nb' })).toBe(true)
  })

  it('is changed by the text, a caption or the include box', () => {
    expect(sameDraft(saved, { ...saved, text: 'こんばんは' })).toBe(false)
    expect(sameDraft(saved, { ...saved, style_captions: [] })).toBe(false)
    expect(sameDraft(saved, { ...saved, style_captions: ['静かに'] })).toBe(false)
    expect(sameDraft(saved, { ...saved, included: false })).toBe(false)
  })
})

describe('dropping on the recordings', () => {
  const idle = { busy: false, waiting: false }
  const waiting = { busy: false, waiting: true }

  it('imports folders, with the CSV beside them', () => {
    expect(planDrop(['D:\\voice'], idle)).toEqual({
      kind: 'import',
      folders: ['D:\\voice'],
      csv: undefined,
    })
    expect(planDrop(['D:\\a.wav'], waiting)).toEqual({ kind: 'not_a_folder' })
  })

  it('ignores what needs a transcription while a task runs', () => {
    expect(planDrop(['D:\\voice'], waiting)).toEqual({ kind: 'ignore' })
    expect(planDrop(['D:\\voice', 'D:\\lines.csv'], waiting).kind).toBe('import')
    expect(planDrop(['D:\\voice', 'D:\\lines.csv'], { busy: true, waiting: true }).kind).toBe(
      'ignore',
    )
  })
})

describe('recordings', () => {
  it('is ok, review or problem, or transcribing while a transcription lists it', () => {
    expect(recordingStatus(material())).toBe('ok')
    expect(recordingStatus(material({ needs_review: true }))).toBe('review')
    expect(recordingStatus(material({ needs_review: true, error: 'broken' }))).toBe('problem')
    expect(recordingStatus(material({ needs_review: true, not_japanese: true }))).toBe('language')
    expect(recordingStatus(material({ transcribing: true, error: 'broken' }))).toBe('transcribing')
  })

  it('leaves recordings being transcribed out of the review filter', () => {
    const items = [
      material({ id: '1', transcribing: true, text: '' }),
      material({ id: '2', needs_review: true }),
    ]
    expect(filterRecordings(items, '', true).map((item) => item.id)).toEqual(['2'])
  })

  it('filters by text or file name and by attention', () => {
    const items = [
      material({ id: '1', text: '雨が降る', file_name: 'x.wav' }),
      material({ id: '2', text: '晴れ', file_name: 'rain.wav', needs_review: true }),
    ]
    expect(filterRecordings(items, '雨', false).map((item) => item.id)).toEqual(['1'])
    expect(filterRecordings(items, 'RAIN', false).map((item) => item.id)).toEqual(['2'])
    expect(filterRecordings(items, '', true).map((item) => item.id)).toEqual(['2'])
  })

  it('cleans style captions', () => {
    expect(cleanCaptions([' shyly ', '', 'shyly', 'hesitantly'])).toEqual(['shyly', 'hesitantly'])
  })
})

describe('preprocessing', () => {
  it('follows the phase events and their progress', () => {
    let state: PreprocessProgress = {}
    state = reducePreprocess(state, event('stage', { phase: 'check' }))
    expect(preprocessSteps(state.phase, 'running')).toEqual(['active', 'pending', 'pending'])
    state = reducePreprocess(
      state,
      event('progress', { phase: 'encode', step: 4, total: 18, item: 'b.wav' }),
    )
    expect(state).toMatchObject({ phase: 'encode', step: 4, total: 18, item: 'b.wav' })
    expect(preprocessSteps(state.phase, 'running')).toEqual(['done', 'active', 'pending'])
    state = reducePreprocess(state, event('error', { phase: 'encode' }))
    expect(state.outcome).toBe('failed')
    expect(preprocessSteps(state.phase, 'failed')).toEqual(['done', 'failed', 'pending'])
    expect(preprocessSteps('write', 'completed')).toEqual(['done', 'done', 'done'])
    expect(preprocessSteps(null, 'idle')).toEqual(['pending', 'pending', 'pending'])
  })

  const project = (fields: Partial<Project> = {}) =>
    ({
      initialized: false,
      initialization: null,
      last_attempt: null,
      materials: [material()],
      ...fields,
    }) as Project

  it('heads the step with the state that matters most', () => {
    expect(preprocessHead(project(), true, [])).toBe('running')
    expect(preprocessHead(project({ initialized: true }), false, [])).toBe('done')
    expect(
      preprocessHead(project(), false, [{ material_id: 'm1', file_name: 'a.wav', reason: 'x' }]),
    ).toBe('problems')
    expect(preprocessHead(project({ materials: [material({ included: false })] }), false, [])).toBe(
      'nothing',
    )
    expect(preprocessHead(project({ last_attempt: { status: 'failed' } }), false, [])).toBe(
      'failed',
    )
    expect(preprocessHead(project({ last_attempt: { status: 'stopped' } }), false, [])).toBe(
      'stopped',
    )
    expect(preprocessHead(project({ initialization: { status: 'completed' } }), false, [])).toBe(
      'changed',
    )
    expect(preprocessHead(project(), false, [])).toBe('pending')
  })
})

describe('training', () => {
  it('merges live loss after the recorded series, later values winning', () => {
    expect(
      mergeLoss(
        [
          [10, 0.6],
          [20, 0.55],
        ],
        [
          [20, 0.54],
          [30, 0.5],
          [40, Number.NaN],
        ],
      ),
    ).toEqual([
      [10, 0.6],
      [20, 0.54],
      [30, 0.5],
    ])
  })

  it('smooths the loss with a moving average', () => {
    const smooth = smoothLoss(
      [
        [1, 1],
        [2, 0],
      ],
      0.5,
    )
    expect(smooth).toEqual([
      [1, 1],
      [2, 0.5],
    ])
  })

  it('writes learning rates in the short scientific form', () => {
    expect(formatLearningRate(0.0001)).toBe('1e-4')
    expect(formatLearningRate(0.000025)).toBe('2.5e-5')
    expect(formatLearningRate(undefined)).toBe('')
  })

  it('colours runs by status', () => {
    expect(runTone({ status: 'running', training: true })).toBe('accent')
    expect(runTone({ status: 'completed', training: false })).toBe('ok')
    expect(runTone({ status: 'interrupted', training: false })).toBe('warn')
    expect(runTone({ status: 'failed', training: false })).toBe('danger')
    expect(runPhase({ status: 'interrupted', training: false })).toBe('stopped')
  })

  it('names a new run apart from the others', () => {
    expect(uniqueRunName('haru', ['yui'])).toBe('haru')
    expect(uniqueRunName('haru', ['haru', 'haru 2'])).toBe('haru 3')
  })
})

describe('new-run form', () => {
  const fields = {
    max_steps: '4000',
    learning_rate: '1e-4',
    batch_size: '1',
    gradient_accumulation_steps: '1',
    lora_r: '16',
    lora_alpha: '32',
    save_every: '500',
    warmup_steps: '0',
    valid_every: '0',
    seed: '',
    gradient_checkpointing: 'true',
    length_bucket_enabled: '',
  }

  it('reads the fields as training values', () => {
    expect(toValues(fields)).toMatchObject({
      max_steps: 4000,
      learning_rate: 0.0001,
      seed: 0,
      gradient_checkpointing: true,
      length_bucket_enabled: null,
    })
  })

  it('accepts a complete form', () => {
    expect(validateRunForm({ name: 'haru', values: toValues(fields) }, 72)).toEqual({})
  })

  it('reports each wrong field', () => {
    const errors = validateRunForm(
      {
        name: ' ',
        values: toValues({
          ...fields,
          max_steps: '',
          learning_rate: '0.5',
          batch_size: '100',
          lora_r: '1.5',
          warmup_steps: '-1',
        }),
      },
      72,
    )
    expect(errors).toEqual({
      name: 'page_models.error_name',
      max_steps: 'page_models.error_not_set',
      learning_rate: 'page_models.error_learning_rate',
      batch_size: 'page_models.error_batch_too_large',
      lora_r: 'page_models.error_positive',
      warmup_steps: 'page_models.error_not_negative',
    })
  })

  it('estimates samples per step and epochs', () => {
    expect(
      epochHint({ max_steps: 1000, batch_size: 2, gradient_accumulation_steps: 2 }, 100),
    ).toEqual({
      perStep: 4,
      epochs: 40,
      few: false,
    })
  })
})
