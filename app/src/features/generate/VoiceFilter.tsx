import { useTranslation } from 'react-i18next'
import type { HistoryRecord, Voice } from '@/api/generation'
import { Select } from '@/components/ui/select'
import { ALL_VOICES, recordVoices } from './recordVoices'

/** Chooses the voice whose generations are listed. */
export function VoiceFilter({
  records,
  voices,
  value,
  onChange,
  className,
}: {
  records: readonly HistoryRecord[]
  voices: readonly Voice[]
  value: string
  onChange: (value: string) => void
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <Select
      aria-label={t('page_generate.filter_voice')}
      className={className}
      value={value}
      onValueChange={onChange}
      options={[
        { value: ALL_VOICES, label: t('page_generate.all_voices') },
        ...recordVoices(t, records, voices).map((voice) => ({
          value: voice.key,
          label: voice.name,
          detail: t(
            voice.gone ? 'page_generate.voice_records_gone' : 'page_generate.voice_records',
            {
              count: voice.count,
            },
          ),
        })),
      ]}
    />
  )
}
