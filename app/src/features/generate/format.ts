import type { TFunction } from 'i18next'
import { BASE_MODEL, type HistoryRecord, type LoraModel } from '@/api/generation'
import { loraModelAvatar, type AvatarSource } from '@/features/avatars/avatar'
import { scanTags } from '@/features/tag-editor/tags'

/** How long ago `created` (an ISO time) was, or its date when that is more than a week. */
export function timeAgo(t: TFunction, created: string, now = Date.now()): string {
  const time = Date.parse(created)
  if (Number.isNaN(time)) return ''
  const minutes = Math.floor((now - time) / 60_000)
  if (minutes < 1) return t('page_generate.just_now')
  if (minutes < 60) return t('page_generate.minutes_ago', { count: minutes })
  if (minutes < 24 * 60) return t('page_generate.hours_ago', { count: Math.floor(minutes / 60) })
  if (minutes < 7 * 24 * 60) {
    return t('page_generate.days_ago', { count: Math.floor(minutes / (24 * 60)) })
  }
  return new Date(time).toLocaleDateString()
}

/** What a record was made with, in the reader's language: a LoRA model by its name, the base
 * model by what gave it its voice. */
export function recordModelName(
  t: TFunction,
  record: HistoryRecord,
  loraModels: readonly LoraModel[],
): string {
  const { lora_model_id: id, request } = record
  if (!id && !request.lora_adapter) {
    if (request.ref_wavs?.length) return t('page_generate.record_voice_reference')
    if (request.voice_caption) return t('page_generate.record_voice_caption')
    return t('page_generate.base_model')
  }
  // A model that is gone keeps the name it was recorded with.
  const known = loraModels.find((loraModel) => loraModel.id === id)
  return known?.name ?? record.lora_model
}

/** The text of a record without its tags' markup, for a one-line summary. */
export function recordSummary(record: HistoryRecord): string {
  const text = record.request.text
  let result = ''
  let last = 0
  for (const token of scanTags(text)) {
    result += text.slice(last, token.from)
    last = token.to
  }
  result += text.slice(last)
  return result.replace(/\s+/g, ' ').trim() || text.trim()
}

/** The seconds the stages of a generation took together. */
export function elapsedSeconds(record: HistoryRecord): number | null {
  if (!record.timings?.length) return null
  return record.timings.reduce((sum, [, seconds]) => sum + seconds, 0)
}

/** What a trained or imported LoRA model is listed with under its name. */
export function loraModelDetail(t: TFunction, loraModel: LoraModel): string {
  const parts = [
    // Two projects may each have a model of this name.
    loraModel.project_name !== loraModel.name && loraModel.project_name,
    loraModel.base_name,
    loraModel.step ? t('page_generate.trained_steps', { step: loraModel.step }) : null,
  ]
  return parts.filter(Boolean).join(' · ')
}

/** The avatar of the LoRA model a record was made with; `name` is how the record names it. */
export function recordAvatar(
  record: HistoryRecord,
  loraModels: readonly LoraModel[],
  name: string,
): AvatarSource {
  const loraModel = loraModels.find((item) => item.id === record.lora_model_id)
  if (loraModel) return loraModelAvatar(loraModel)
  return { colourKey: record.lora_model_id ?? BASE_MODEL, name, owner: null, version: null }
}

/** The avatar of the base model alone. */
export function defaultAvatar(name: string): AvatarSource {
  return { colourKey: BASE_MODEL, name, owner: null, version: null }
}

/** "length · when" of a history row, which follows the LoRA model's name. */
export function recordMeta(t: TFunction, record: HistoryRecord): string {
  return [
    t('page_generate.seconds', { seconds: record.duration.toFixed(1) }),
    timeAgo(t, record.created),
  ]
    .filter(Boolean)
    .join(' · ')
}
