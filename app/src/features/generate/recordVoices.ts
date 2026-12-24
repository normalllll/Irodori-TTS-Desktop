import type { TFunction } from 'i18next'
import { DEFAULT_VOICE, type HistoryRecord, type Voice } from '@/api/generation'
import { recordVoiceName } from './format'

/** The value of the filter that shows every record. */
export const ALL_VOICES = ''

/** What the records of one voice have in common: the model, which may be deleted since, or for
 * the base model what gave it its voice. */
export function recordVoiceKey(
  t: TFunction,
  record: HistoryRecord,
  voices: readonly Voice[],
): string {
  return record.voice_id ?? `${DEFAULT_VOICE}:${recordVoiceName(t, record, voices)}`
}

export interface RecordVoice {
  key: string
  name: string
  count: number
  /** The model is no longer there; its name is the recorded one. */
  gone: boolean
}

/** The voices of the records, the one used last first. */
export function recordVoices(
  t: TFunction,
  records: readonly HistoryRecord[],
  voices: readonly Voice[],
): RecordVoice[] {
  const found = new Map<string, RecordVoice>()
  for (const record of records) {
    const key = recordVoiceKey(t, record, voices)
    const known = found.get(key)
    if (known) known.count += 1
    else
      found.set(key, {
        key,
        name: recordVoiceName(t, record, voices),
        count: 1,
        gone: !!record.voice_id && !voices.some((voice) => voice.id === record.voice_id),
      })
  }
  return [...found.values()]
}
