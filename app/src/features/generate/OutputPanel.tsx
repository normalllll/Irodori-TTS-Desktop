import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { generationApi, historyAudioPath, type HistoryRecord } from '@/api/generation'
import { showApiError } from '@/api/messages'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { EmptyState } from '@/components/ui/empty-state'
import { Segmented } from '@/components/ui/segmented'
import { Waveform } from '@/features/audio/Waveform'
import { pickSaveFile, revealPath } from '@/platform/files'
import { elapsedSeconds } from './format'
import { useShortWindow } from './useShortWindow'

function Output({ record }: { record: HistoryRecord }) {
  const { t } = useTranslation()
  const short = useShortWindow()
  const [candidate, setCandidate] = useState(0)
  const [exported, setExported] = useState<string | null>(null)
  const candidates = record.candidates ?? []
  const several = candidates.length > 1
  const chosen = several ? Math.min(candidate, candidates.length - 1) : null
  const audio = chosen === null ? record.audio : candidates[chosen]!
  const duration = (chosen === null ? null : record.durations?.[chosen]) ?? record.duration
  const elapsed = elapsedSeconds(record)

  const meta = [
    record.seed != null && t('page_generate.seed_value', { seed: record.seed }),
    t('page_generate.seconds', { seconds: duration.toFixed(1) }),
    elapsed !== null && t('page_generate.took', { seconds: elapsed.toFixed(1) }),
  ]
    .filter(Boolean)
    .join(' · ')

  const reveal = async () => {
    try {
      await revealPath(audio)
    } catch (error) {
      showApiError(t, t('page_generate.open_failed'), error)
    }
  }

  const exportWav = async () => {
    try {
      const destination = await pickSaveFile({
        defaultPath: `${record.id}.wav`,
        filters: [{ name: 'WAV', extensions: ['wav'] }],
      })
      if (!destination) return
      await generationApi.exportRecord(record.id, destination, chosen)
      setExported(destination)
    } catch (error) {
      showApiError(t, t('page_generate.export_failed'), error)
    }
  }

  const note = exported ? t('page_generate.exported_to', { path: exported }) : meta

  return (
    <>
      <div className="flex min-w-0 items-center gap-2.5">
        <h2 className="m-0 shrink-0 text-sm font-extrabold">{t('page_generate.output')}</h2>
        {several && (
          <Segmented
            size="sm"
            aria-label={t('page_generate.candidates')}
            value={String(chosen)}
            onValueChange={(value) => {
              setCandidate(Number(value))
              setExported(null)
            }}
            options={candidates.map((_, index) => ({
              value: String(index),
              label: t('page_generate.candidate', { n: index + 1 }),
            }))}
            className="shrink-0"
          />
        )}
        <span
          role={exported ? 'status' : undefined}
          title={note}
          className={cn(
            'min-w-0 flex-1 truncate text-xs font-medium text-muted',
            !exported && 'font-display',
          )}
        >
          {note}
        </span>
        <Button onClick={() => void reveal()}>{t('page_generate.open_folder')}</Button>
        <Button variant="primary" onClick={() => void exportWav()}>
          {t('page_generate.export_wav')}
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 items-center">
        <Waveform
          path={historyAudioPath(record.id, chosen ?? undefined)}
          height={short ? 48 : 84}
          className="w-full gap-4"
        />
      </div>
    </>
  )
}

/** The generation being looked at, with its player and what can be done with its file. */
export function OutputPanel({ record }: { record: HistoryRecord | null }) {
  const { t } = useTranslation()
  const short = useShortWindow()
  return (
    <section
      aria-label={t('page_generate.output')}
      className={cn(
        'flex shrink-0 flex-col gap-2 rounded-panel bg-surface px-5 shadow-panel',
        short ? 'h-[140px] py-3' : 'h-[206px] py-3.5',
      )}
    >
      {record ? (
        // Candidate and export notes belong to one record.
        <Output key={record.id} record={record} />
      ) : (
        <>
          <h2 className="m-0 text-sm font-extrabold">{t('page_generate.output')}</h2>
          <EmptyState
            title={t('page_generate.no_output')}
            description={short ? undefined : t('page_generate.no_output_hint')}
            className="min-h-0 flex-1 p-0"
          />
        </>
      )}
    </section>
  )
}
