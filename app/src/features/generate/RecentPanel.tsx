import { ArrowUndo16Regular } from '@fluentui/react-icons'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { historyAudioPath, type HistoryRecord, type Voice } from '@/api/generation'
import { apiErrorMessage } from '@/api/messages'
import { cn } from '@/components/ui/cn'
import { ModelAvatar } from '@/features/avatars/ModelAvatar'
import { recordAvatar, recordMeta, recordSummary, recordVoiceName } from './format'
import { HistoryDialog, recordsOfVoice } from './HistoryDialog'
import { Panel, PANEL_TITLE } from './Panel'
import { PlayButton } from './PlayButton'
import { useVoices } from './queries'
import { ALL_VOICES, recordVoiceKey, recordVoices } from './recordVoices'
import { VoiceFilter } from './VoiceFilter'
import type { RecordActions } from './useRecordActions'

/** How many generations the column lists; the dialog has all of them. */
const RECENT = 12

function RecentRow({
  record,
  shown,
  actions,
  voices,
}: {
  record: HistoryRecord
  shown: boolean
  actions: RecordActions
  voices: readonly Voice[]
}) {
  const { t } = useTranslation()
  const summary = recordSummary(record)
  const voice = recordVoiceName(t, record, voices)
  return (
    <li
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-card px-1 py-1 tight:leading-tight',
        shown && 'bg-row-active',
      )}
    >
      <PlayButton
        path={historyAudioPath(record.id)}
        label={t('page_generate.play_record', { text: summary })}
        className="size-7 bg-fill-strong"
      />
      <button
        type="button"
        aria-current={shown}
        onClick={() => actions.show(record)}
        title={summary}
        className="flex min-w-0 flex-1 flex-col border-0 bg-transparent p-0 text-left text-fg"
      >
        <span lang="ja" className="max-w-full truncate text-[13px] font-medium">
          {summary}
        </span>
        {/* A long name elides; the length and age stay. */}
        <span className="flex max-w-full items-center text-[11px] font-medium whitespace-pre text-muted">
          <ModelAvatar source={recordAvatar(record, voices, voice)} size={14} className="mr-1" />
          <span className="min-w-0 truncate" title={voice}>
            {voice}
          </span>
          <span className="shrink-0">{` · ${recordMeta(t, record)}`}</span>
        </span>
      </button>
      <button
        type="button"
        aria-label={t('page_generate.fill_back')}
        title={t('page_generate.fill_back')}
        onClick={() => void actions.fillBack(record)}
        className="flex size-7 shrink-0 items-center justify-center rounded-control-sm border-0 bg-transparent p-0 text-muted hover:text-fg"
      >
        <ArrowUndo16Regular aria-hidden />
      </button>
    </li>
  )
}

export function RecentPanel({
  records,
  error,
  shownId,
  actions,
  running,
}: {
  records: readonly HistoryRecord[] | undefined
  error: unknown
  shownId: string | null
  actions: RecordActions
  /** A generation is under way, so another cannot be started. */
  running: boolean
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const voices = useVoices().data ?? []
  const [wanted, setWanted] = useState(ALL_VOICES)
  const all = records ?? []
  // The last record of the chosen voice may be deleted: every voice is shown again.
  const voice = all.some((record) => recordVoiceKey(t, record, voices) === wanted)
    ? wanted
    : ALL_VOICES
  const several = recordVoices(t, all, voices).length > 1

  return (
    <Panel
      aria-labelledby="generate-recent"
      // Never less than the title and three rows.
      className="min-h-[191px] flex-1 gap-1 overflow-hidden tight:min-h-[162px]"
    >
      <div className="mb-1 flex min-w-0 items-center gap-2">
        <h2 id="generate-recent" className={cn(PANEL_TITLE, 'min-w-0 flex-1 truncate')}>
          {t('page_generate.recent_title')}
        </h2>
        {several && (
          <VoiceFilter
            records={all}
            voices={voices}
            value={voice}
            onChange={setWanted}
            className="w-32 shrink [&>button]:h-7 [&>button]:bg-fill [&>button]:text-xs"
          />
        )}
        {records && records.length > 0 && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="shrink-0 border-0 bg-transparent p-0 text-[12.5px] font-bold text-accent-text underline hover:text-accent-hover"
          >
            {t('page_generate.all_records', { count: records.length })}
          </button>
        )}
      </div>
      {error ? (
        <p role="alert" className="m-0 text-xs break-words text-danger-text">
          {apiErrorMessage(t, error)}
        </p>
      ) : records?.length === 0 ? (
        <p className="m-0 py-2 text-xs text-muted">{t('page_generate.history_empty')}</p>
      ) : (
        <ul className="m-0 min-h-0 flex-1 list-none overflow-x-hidden overflow-y-auto p-0">
          {recordsOfVoice(t, all, voices, voice)
            .slice(0, RECENT)
            .map((record) => (
              <RecentRow
                key={record.id}
                record={record}
                shown={record.id === shownId}
                actions={actions}
                voices={voices}
              />
            ))}
        </ul>
      )}
      <HistoryDialog
        open={open}
        onOpenChange={setOpen}
        records={all}
        voice={voice}
        onVoiceChange={setWanted}
        actions={actions}
        running={running}
      />
    </Panel>
  )
}
