import type { TFunction } from 'i18next'
import type { HistoryRecord, Voice } from '@/api/generation'
import { isMessage, translateMessage } from '@/api/messages'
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

/** The voice of a record in the reader's language: a model by its name, the base model by
 * what gave it its voice. */
export function recordVoiceName(
  t: TFunction,
  record: HistoryRecord,
  voices: readonly Voice[],
): string {
  const { voice_id: id, request } = record
  if (!id && !request.lora_adapter) {
    if (request.ref_wavs?.length) return t('page_generate.record_voice_reference')
    if (request.voice_caption) return t('page_generate.record_voice_caption')
    return t('page_generate.default_voice')
  }
  // A model that is gone keeps the name it was recorded with.
  const known = voices.find((voice) => voice.id === id)
  return known?.name ?? (isMessage(record.voice) ? translateMessage(t, record.voice) : '')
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

/** What a trained or imported voice is listed with under its name. */
export function voiceDetail(t: TFunction, voice: Voice): string {
  const parts = [
    voice.base_name,
    voice.step ? t('page_generate.trained_steps', { step: voice.step }) : null,
  ]
  return parts.filter(Boolean).join(' · ')
}

const AVATARS = ['bg-pink', 'bg-[#6B9BD8]', 'bg-[#E6A15A]', 'bg-[#E2574C]']

/** One solid colour per voice, the same wherever it is listed. */
export function avatarColor(id: string): string {
  let sum = 0
  for (const char of id) sum += char.codePointAt(0)!
  return AVATARS[sum % AVATARS.length]!
}

export function initial(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase()
}

/** "length · when" of a history row, which follows the voice's name. */
export function recordMeta(t: TFunction, record: HistoryRecord): string {
  return [
    t('page_generate.seconds', { seconds: record.duration.toFixed(1) }),
    timeAgo(t, record.created),
  ]
    .filter(Boolean)
    .join(' · ')
}
