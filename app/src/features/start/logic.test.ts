import { describe, expect, it } from 'bun:test'
import type { AsrResponse, EnvironmentResponse, ResourcesResponse } from '@/api/resources'
import { addonNeeded, chosenDownloads, modelState, overallProgress, summarize } from './logic'

type Item = ResourcesResponse['downloads'][number]

const item = (key: string, extra: Partial<Item> = {}): Item =>
  ({
    key,
    title: key,
    tier: 'speech',
    reason: { key: 'models.speech_reason', params: { need: 7 } },
    backend: null,
    base: 'v5-small',
    variant: null,
    size: 1000,
    missing_size: extra.installed ? 0 : 1000,
    installed: false,
    ...extra,
  }) as Item

const speech = (installed = false) => item('speech', { installed })
const low = item('variant:v5-small:low_vram', {
  variant: 'low_vram',
  reason: { key: 'models.low_vram_reason', params: { need: 5 } } as unknown as Item['reason'],
})
const compute = (installed = false) =>
  item('pytorch', { base: null, reason: { key: 'pytorch.reason' } as Item['reason'], installed })
const whisper = (installed = false) =>
  item('whisper', { tier: 'recommended', backend: 'whisper', base: null, installed })

const resources = (downloads: Item[], extra: Partial<ResourcesResponse> = {}): ResourcesResponse =>
  ({
    ready: false,
    speech_ready: downloads.some((d) => d.tier === 'speech' && d.key !== 'pytorch' && d.installed),
    compute_ready: downloads.every((d) => d.key !== 'pytorch' || d.installed),
    size_gb: null,
    bases: [],
    downloads,
    disk_free: 1_000_000,
    ...extra,
  }) as ResourcesResponse

const asr = {
  main: 'whisper',
  check: 'none',
  backends: [{ key: 'whisper', vram: 5 }],
} as unknown as AsrResponse

const environment = (card: number | null, gpu: object | null = { name: 'g' }) =>
  ({ card_memory_gb: card, device: { gpu } }) as unknown as EnvironmentResponse

const summary = (downloads: Item[], extra: Partial<Parameters<typeof summarize>[0]> = {}) =>
  summarize({
    resources: resources(downloads),
    asr,
    environment: environment(12),
    downloading: false,
    failed: new Set(),
    ...extra,
  })

describe('what the main button downloads', () => {
  const keys = (downloads: Item[], card: number) =>
    chosenDownloads(resources(downloads), asr, card).map((d) => d.key)

  it('takes the standard model and the recommended ones that fit', () => {
    expect(keys([speech(), low, whisper()], 12)).toEqual(['speech', 'whisper'])
  })

  it('takes the low memory model on a card the standard one does not fit', () => {
    expect(keys([speech(), low, whisper()], 6)).toEqual([low.key])
  })

  it('leaves installed models out', () => {
    expect(keys([speech(true), low, whisper(true)], 12)).toEqual([])
  })

  it('suggests transcription models only while none is installed', () => {
    const second = item('other', { tier: 'recommended', backend: 'other', base: null })
    expect(keys([speech(true), whisper(), second], 12)).toEqual(['whisper', 'other'])
    // One is enough: the start page is ready, and no second one is asked for.
    expect(keys([speech(true), whisper(true), second], 12)).toEqual([])
    expect(summary([speech(true), whisper(true), second])).toMatchObject({
      state: 'ready',
      open: 0,
      primary: 'create',
    })
  })

  it('takes another transcription model only when no recommended one fits', () => {
    const check = item('check', { tier: 'recommended', backend: 'check', base: null })
    const small = item('small', { tier: 'optional', backend: 'small', base: null })
    const other = item('other', { tier: 'optional', backend: 'other', base: null })
    const models = {
      ...asr,
      backends: [
        { key: 'whisper', vram: 4.5 },
        { key: 'check', vram: 5.5 },
        { key: 'small', vram: 2.4 },
        { key: 'other', vram: 2 },
      ],
    } as unknown as AsrResponse
    const suggested = (card: number) =>
      chosenDownloads(resources([speech(true), whisper(), check, small, other]), models, card).map(
        (d) => d.key,
      )
    expect(suggested(8)).toEqual(['whisper', 'check'])
    expect(suggested(6)).toEqual(['whisper'])
    expect(suggested(4)).toEqual(['small'])
    expect(suggested(3)).toEqual([])
  })

  it('suggests only the model whose add-on is all that is missing', () => {
    const fun = item('fun', { tier: 'optional', backend: 'fun', base: null, missing_size: 58 })
    const lacking = {
      main: 'fun',
      check: 'whisper',
      backends: [
        { key: 'whisper', vram: 5 },
        { key: 'fun', title: 'Fun', vram: 3, models_ready: true, missing: [{ size: 58 }] },
      ],
    } as unknown as AsrResponse
    expect(addonNeeded(lacking)).toEqual({ key: 'fun', title: 'Fun', bytes: 58 })
    expect(addonNeeded(asr)).toBeNull()
    expect(summary([speech(true), whisper(), fun], { asr: lacking })).toMatchObject({
      keys: ['fun'],
      neededBytes: 58,
    })
  })

  it('takes the compute environment first while it is missing', () => {
    expect(keys([compute(), speech(), low, whisper()], 12)).toEqual([
      'pytorch',
      'speech',
      'whisper',
    ])
    expect(keys([compute(), speech(true), low, whisper(true)], 12)).toEqual(['pytorch'])
    expect(keys([compute(true), speech(true), low, whisper(true)], 12)).toEqual([])
  })
})

describe('the compute environment', () => {
  it('keeps the summary from being ready while it is missing', () => {
    expect(summary([compute(), speech(true), whisper(true)])).toMatchObject({
      state: 'missing',
      open: 1,
      keys: ['pytorch'],
      neededBytes: 1000,
      primary: 'download',
    })
    expect(summary([compute(true), speech(true), whisper(true)])).toMatchObject({
      state: 'ready',
      open: 0,
      primary: 'create',
    })
  })

  it('shows a failed download as failed', () => {
    expect(
      summary([compute(), speech(true), whisper(true)], { failed: new Set(['pytorch']) }).state,
    ).toBe('failed')
  })
})

describe('summary', () => {
  it('counts what is missing and offers the download', () => {
    expect(summary([speech(), whisper()])).toMatchObject({
      state: 'missing',
      open: 2,
      neededBytes: 2000,
      primary: 'download',
      keys: ['speech', 'whisper'],
    })
  })

  it('counts a missing graphics card and a full disk', () => {
    const result = summarize({
      resources: resources([speech()], { disk_free: 10 }),
      environment: environment(null, null),
      downloading: false,
      failed: new Set(),
    })
    expect(result.blockers).toEqual(['gpu', 'disk'])
    expect(result.open).toBe(3)
  })

  it('shows a running download', () => {
    expect(summary([speech(), whisper()], { downloading: true }).state).toBe('downloading')
  })

  it('shows a failed download until it is retried', () => {
    const failed = new Set(['whisper'])
    expect(summary([speech(true), whisper()], { failed }).state).toBe('failed')
    expect(summary([speech(true), whisper(true)], { failed }).state).toBe('ready')
  })

  it('offers a new model once everything is there', () => {
    expect(summary([speech(true), whisper(true)])).toMatchObject({
      state: 'ready',
      open: 0,
      primary: 'create',
    })
  })
})

describe('model rows', () => {
  const state = (extra: Partial<Parameters<typeof modelState>[0]>) =>
    modelState({
      item: whisper(),
      asr,
      memoryGb: 12,
      downloading: false,
      current: null,
      requested: [],
      failed: new Set(),
      paused: new Set(),
      ...extra,
    })

  it('says what is happening to a model', () => {
    expect(state({})).toBe('missing')
    expect(state({ memoryGb: 4 })).toBe('too-large')
    expect(state({ item: whisper(true) })).toBe('installed')
    expect(state({ downloading: true, current: 'whisper' })).toBe('downloading')
    expect(state({ downloading: true, requested: ['whisper'] })).toBe('queued')
    expect(state({ failed: new Set(['whisper']) })).toBe('failed')
    expect(state({ paused: new Set(['whisper']) })).toBe('paused')
  })
})

describe('overall progress', () => {
  it('adds the finished models to the running one', () => {
    const requested = { a: 2e9, b: 3e9 }
    expect(overallProgress({ step: 1000, total: 3000 }, requested, new Set(['a']), 'b')).toEqual({
      doneBytes: 3e9,
      totalBytes: 5e9,
    })
  })

  it('keeps counting the shared files that came before a base model', () => {
    const requested = { speech: 5e9 }
    const progress = (step: number, total: number, current: string | null) =>
      overallProgress({ step, total }, requested, new Set(), current).doneBytes
    expect(progress(400, 400, null)).toBe(4e8)
    expect(progress(100, 4600, 'speech')).toBe(5e8)
  })

  it('falls back to the task when nothing was asked for here', () => {
    expect(overallProgress({ step: 5, total: 10 }, {}, new Set(), null)).toEqual({
      doneBytes: 5e6,
      totalBytes: 10e6,
    })
  })
})
