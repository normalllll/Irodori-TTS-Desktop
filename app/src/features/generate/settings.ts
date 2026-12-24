import {
  BASE_MODEL,
  type GenerationSettings,
  type HistoryRecord,
  type RecordedRequest,
  type LoraModel,
} from '@/api/generation'

/** Where the voice comes from; the model takes one of the two, never both. */
export type SourceMode = 'reference' | 'caption'

/** What the inactive source holds, so that switching back restores it. */
export interface Stash {
  voice_caption?: string
  references?: GenerationSettings['references']
}

export type GuidanceKey = 'cfg_text' | 'cfg_speaker' | 'cfg_voice' | 'cfg_style' | 'cfg_tag'

export const GUIDANCE_DEFAULTS: Record<GuidanceKey, number> = {
  cfg_text: 3,
  cfg_speaker: 5,
  cfg_voice: 3,
  cfg_style: 5,
  cfg_tag: 5,
}

export const SEED_LIMIT = 2147483647

/** The longest reference audio the model reads, in seconds. */
export const REFERENCE_SECONDS = 120

export const DEFAULT_SETTINGS: GenerationSettings = {
  voice_caption: '',
  style_caption: '',
  references: [],
  trim_tail: true,
  steps: 40,
  seed: -1,
  num_candidates: 1,
  seconds: 0,
  duration_scale: 1,
  speaker_strength: 1,
  ...GUIDANCE_DEFAULTS,
}

export function defaultMode(settings: GenerationSettings): SourceMode {
  if (settings.references.length > 0) return 'reference'
  return settings.voice_caption.trim() ? 'caption' : 'reference'
}

/** The "speaker" guidance weighs the reference audio or the caption, whichever gives the voice. */
export function speakerGuidance(mode: SourceMode): 'cfg_speaker' | 'cfg_voice' {
  return mode === 'reference' ? 'cfg_speaker' : 'cfg_voice'
}

/** The settings as the backend takes them: without the source that is not in use. */
export function effectiveSettings(
  settings: GenerationSettings,
  mode: SourceMode,
): GenerationSettings {
  return mode === 'reference' ? { ...settings, voice_caption: '' } : { ...settings, references: [] }
}

/** Puts what the inactive source held back beside the saved settings. */
export function restoreStash(
  settings: GenerationSettings,
  mode: SourceMode,
  stash: Stash | undefined,
): GenerationSettings {
  if (mode === 'reference') {
    return settings.voice_caption || !stash?.voice_caption
      ? settings
      : { ...settings, voice_caption: stash.voice_caption }
  }
  return settings.references.length > 0 || !stash?.references
    ? settings
    : { ...settings, references: stash.references }
}

/** The LoRA model a record was made with; `null` when it is no longer there. */
export function recordModel(
  record: HistoryRecord,
  loraModels: readonly LoraModel[],
): string | null {
  const id = record.lora_model_id
  if (id) return loraModels.some((loraModel) => loraModel.id === id) ? id : null
  // A record without an id but with an adapter used a model that cannot be told any more.
  return record.request.lora_adapter ? null : BASE_MODEL
}

/** The settings a record's request stands for; anything the request lacks keeps its value. */
export function recordSettings(
  record: HistoryRecord,
  current: GenerationSettings,
  references: GenerationSettings['references'],
): GenerationSettings {
  const request: RecordedRequest = record.request
  // The seed that was used reproduces the audio, also when a random one was asked for.
  const seed = record.seed ?? request.seed
  return {
    ...current,
    voice_caption: request.voice_caption ?? '',
    style_caption: request.style_caption ?? '',
    references,
    trim_tail: request.trim_tail ?? current.trim_tail,
    // The fast model's steps are its own, not a setting of the LoRA model.
    steps: record.model === 'fast' ? current.steps : (request.num_steps ?? current.steps),
    seed: seed ?? -1,
    num_candidates: request.num_candidates ?? current.num_candidates,
    seconds: request.seconds ?? 0,
    duration_scale: request.duration_scale ?? current.duration_scale,
    cfg_text: request.cfg_scale_text ?? current.cfg_text,
    cfg_voice: request.cfg_scale_voice ?? current.cfg_voice,
    cfg_style: request.cfg_scale_style ?? current.cfg_style,
    cfg_tag: request.cfg_scale_tag ?? current.cfg_tag,
    cfg_speaker: request.cfg_scale_speaker ?? current.cfg_speaker,
    speaker_strength: request.speaker_kv_scale ?? 1,
  }
}

export function recordMode(record: HistoryRecord): SourceMode | null {
  if (record.request.ref_wavs?.length) return 'reference'
  return record.request.voice_caption ? 'caption' : null
}

export function missingReferences(settings: GenerationSettings): boolean {
  return settings.references.some((reference) => reference.missing)
}
