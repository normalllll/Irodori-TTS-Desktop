import { describe, expect, it } from 'bun:test'
import {
  batchBody,
  BASE_MODEL,
  generationBody,
  historyAudioPath,
  referenceAudioPath,
  type HistoryRecord,
  type LoraModel,
} from '@/api/generation'
import {
  DEFAULT_SETTINGS,
  defaultMode,
  effectiveSettings,
  recordMode,
  recordSettings,
  recordModel,
  restoreStash,
  speakerGuidance,
} from './settings'

const reference = {
  id: 'a',
  path: 'C:\\data\\references\\abc.wav',
  name: 'calm.wav',
  duration: 5,
  missing: false,
}

const both = { ...DEFAULT_SETTINGS, references: [reference], voice_caption: '落ち着いた女性' }

function record(patch: Partial<HistoryRecord> = {}): HistoryRecord {
  return {
    id: '20260101-1',
    created: '2026-01-01T00:00:00+00:00',
    lora_model: 'sora',
    lora_model_id: 'r-1',
    audio: 'C:\\data\\generations\\20260101-1\\audio.wav',
    duration: 4,
    seed: 77,
    request: { text: 'こんにちは' },
    ...patch,
  }
}

const loraModel: LoraModel = {
  id: 'r-1',
  source: 'trained',
  name: 'sora',
  created: '',
  state: 'completed',
}

describe('request building', () => {
  it('leaves the LoRA model out for the base model', () => {
    expect(generationBody('あ', BASE_MODEL, DEFAULT_SETTINGS).lora_model_id).toBeNull()
    expect(generationBody('あ', 'r-1', DEFAULT_SETTINGS).lora_model_id).toBe('r-1')
  })

  it('sends only the voice source in use', () => {
    expect(effectiveSettings(both, 'reference')).toMatchObject({
      references: [reference],
      voice_caption: '',
    })
    expect(effectiveSettings(both, 'caption')).toMatchObject({
      references: [],
      voice_caption: '落ち着いた女性',
    })
  })

  it('sends batch items without their line numbers and problems', () => {
    const body = batchBody(BASE_MODEL, DEFAULT_SETTINGS, [
      { row: 3, text: 'あ', file_name: 'one', problem: null } as never,
    ])
    expect(body.items).toEqual([
      { text: 'あ', voice_caption: undefined, style_caption: undefined, file_name: 'one' },
    ])
  })

  it('addresses audio by record, candidate and reference file name', () => {
    expect(historyAudioPath('a b')).toBe('/v1/history/a%20b/audio')
    expect(historyAudioPath('a', 2)).toBe('/v1/history/a/audio?candidate=2')
    expect(referenceAudioPath(reference)).toBe('/v1/generation/references/abc.wav/audio')
  })
})

describe('the voice source', () => {
  it('is the reference audio unless only a caption is set', () => {
    expect(defaultMode(DEFAULT_SETTINGS)).toBe('reference')
    expect(defaultMode(both)).toBe('reference')
    expect(defaultMode({ ...DEFAULT_SETTINGS, voice_caption: '低い声' })).toBe('caption')
  })

  it('picks which guidance the speaker slider sets', () => {
    expect(speakerGuidance('reference')).toBe('cfg_speaker')
    expect(speakerGuidance('caption')).toBe('cfg_voice')
  })

  it('brings back what the unused source held', () => {
    const saved = { ...DEFAULT_SETTINGS, voice_caption: '低い声' }
    expect(restoreStash(saved, 'caption', { references: [reference] }).references).toEqual([
      reference,
    ])
    expect(
      restoreStash(DEFAULT_SETTINGS, 'reference', { voice_caption: '低い声' }).voice_caption,
    ).toBe('低い声')
  })
})

describe('filling a record back', () => {
  const full = record({
    request: {
      text: 'こんにちは',
      voice_caption: null,
      style_caption: '静かに',
      ref_wavs: [reference.path],
      num_steps: 24,
      num_candidates: 2,
      seed: null,
      seconds: null,
      duration_scale: 1.2,
      cfg_scale_text: 2,
      cfg_scale_voice: 2.5,
      cfg_scale_style: 4,
      cfg_scale_tag: 4.5,
      cfg_scale_speaker: 6,
      speaker_kv_scale: null,
      trim_tail: false,
    },
  })

  it('takes every setting of the request and the seed that was used', () => {
    expect(recordSettings(full, DEFAULT_SETTINGS, [reference])).toEqual({
      voice_caption: '',
      style_caption: '静かに',
      references: [reference],
      trim_tail: false,
      steps: 24,
      seed: 77,
      num_candidates: 2,
      seconds: 0,
      duration_scale: 1.2,
      cfg_text: 2,
      cfg_voice: 2.5,
      cfg_style: 4,
      cfg_tag: 4.5,
      cfg_speaker: 6,
      speaker_strength: 1,
    })
    expect(recordMode(full)).toBe('reference')
  })

  it("keeps the model's steps after a run of the fast model", () => {
    const current = { ...DEFAULT_SETTINGS, steps: 32 }
    expect(recordSettings({ ...full, model: 'fast' }, current, []).steps).toBe(32)
  })

  it('keeps what an older request does not name', () => {
    const current = { ...DEFAULT_SETTINGS, cfg_text: 7, steps: 12 }
    expect(recordSettings(record(), current, [])).toMatchObject({ cfg_text: 7, steps: 12 })
    expect(recordMode(record())).toBeNull()
  })

  it('finds the model the record used, or says it is gone', () => {
    expect(recordModel(record(), [loraModel])).toBe('r-1')
    expect(recordModel(record(), [])).toBeNull()
    expect(recordModel(record({ lora_model_id: null }), [])).toBe(BASE_MODEL)
    const adapter = record({ lora_model_id: null, request: { text: 'あ', lora_adapter: 'C:\\x' } })
    expect(recordModel(adapter, [loraModel])).toBeNull()
  })
})
