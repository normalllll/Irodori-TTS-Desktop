import type { TFunction } from 'i18next'
import type { Voice } from '@/api/generation'
import type { VoiceGroups } from '@/api/voiceGroups'
import { matchesSearch } from '@/features/models/listing'

export interface VoiceSection {
  id: string
  label: string
  voices: Voice[]
}

/** The models a search finds, by the user's categories, then those in none: trained here and
 * imported. A trained model is where its project is. */
export function voiceSections(
  t: TFunction,
  voices: readonly Voice[],
  { groups, members }: VoiceGroups,
  query: string,
): VoiceSection[] {
  const found = voices.filter((voice) =>
    matchesSearch(`${voice.name}\n${voice.project_name ?? ''}`, query),
  )
  const groupOf = (voice: Voice) =>
    members[(voice.source === 'trained' ? voice.project_id : voice.id) ?? ''] ?? null
  const rest = found.filter((voice) => groupOf(voice) === null)
  return [
    ...groups.map((group) => ({
      id: group.id,
      label: group.name,
      voices: found.filter((voice) => groupOf(voice) === group.id),
    })),
    {
      id: 'trained',
      label: t('page_generate.voices_trained'),
      voices: rest.filter((voice) => voice.source === 'trained'),
    },
    {
      id: 'imported',
      label: t('page_generate.voices_imported'),
      voices: rest.filter((voice) => voice.source === 'imported'),
    },
  ].filter((section) => section.voices.length > 0)
}
