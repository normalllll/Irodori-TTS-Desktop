import { ArrowSync16Regular, ArrowUndo16Regular, Delete16Regular } from '@fluentui/react-icons'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { historyAudioPath, type HistoryRecord } from '@/api/generation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose } from '@/components/ui/dialog'
import { TextField } from '@/components/ui/text-field'
import { recordSummary, recordVoiceName, timeAgo } from './format'
import { useVoices } from './queries'
import { PlayButton } from './PlayButton'
import type { RecordActions } from './useRecordActions'

/** Records whose text or model name holds every word of `filter`. */
export function filterRecords(
  records: readonly HistoryRecord[],
  filter: string,
  voiceName: (record: HistoryRecord) => string,
): HistoryRecord[] {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  return records.filter((record) => {
    const haystack =
      `${record.request.text}\n${recordSummary(record)}\n${voiceName(record)}`.toLowerCase()
    return words.every((word) => haystack.includes(word))
  })
}

function IconAction({
  label,
  disabled,
  danger,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  danger?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Button
      size="icon"
      variant={danger ? 'danger' : 'ghost'}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  )
}

export function HistoryDialog({
  open,
  onOpenChange,
  records,
  actions,
  running,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  records: readonly HistoryRecord[]
  actions: RecordActions
  running: boolean
}) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState('')
  const voices = useVoices().data ?? []
  const voiceName = (record: HistoryRecord) => recordVoiceName(t, record, voices)
  const found = open ? filterRecords(records, filter, voiceName) : []

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('page_generate.history_title')}
      className="w-[min(46rem,calc(100vw-2rem))]!"
      footer={<DialogClose render={<Button />}>{t('page_generate.close')}</DialogClose>}
    >
      <div className="flex min-w-0 flex-col gap-2.5">
        <TextField
          aria-label={t('page_generate.filter')}
          placeholder={t('page_generate.filter')}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          // Room for the focus ring, which the scrolling box would clip.
          className="sticky top-0 z-10 bg-surface p-1"
        />
        {found.length === 0 && (
          <p className="m-0 py-4 text-center text-xs text-muted">
            {t(records.length === 0 ? 'page_generate.history_empty' : 'page_generate.no_match')}
          </p>
        )}
        <ul aria-label={t('page_generate.history_title')} className="m-0 list-none p-0">
          {found.map((record) => {
            const summary = recordSummary(record)
            return (
              <li
                key={record.id}
                className="flex min-w-0 items-center gap-2.5 border-b border-fill-strong py-2 last:border-b-0"
              >
                <PlayButton
                  path={historyAudioPath(record.id)}
                  label={t('page_generate.play_record', { text: summary })}
                  className="size-7 bg-fill-strong"
                />
                <button
                  type="button"
                  onClick={() => {
                    actions.show(record)
                    onOpenChange(false)
                  }}
                  title={record.request.text}
                  className="flex min-w-0 flex-1 flex-col border-0 bg-transparent p-0 text-left text-fg"
                >
                  <span lang="ja" className="line-clamp-2 text-[13px] font-medium break-all">
                    {summary}
                  </span>
                  <span className="max-w-full truncate text-[11px] font-medium text-muted">
                    {[
                      voiceName(record),
                      t('page_generate.seconds', { seconds: record.duration.toFixed(1) }),
                      record.seed != null && t('page_generate.seed_value', { seed: record.seed }),
                      timeAgo(t, record.created),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </button>
                <span className="flex shrink-0 gap-0.5">
                  <IconAction
                    label={t('page_generate.generate_again')}
                    disabled={running}
                    onClick={() => {
                      void actions.regenerate(record)
                      onOpenChange(false)
                    }}
                  >
                    <ArrowSync16Regular aria-hidden />
                  </IconAction>
                  <IconAction
                    label={t('page_generate.fill_back')}
                    onClick={() => {
                      void actions.fillBack(record)
                      onOpenChange(false)
                    }}
                  >
                    <ArrowUndo16Regular aria-hidden />
                  </IconAction>
                  <IconAction
                    label={t('page_generate.delete')}
                    danger
                    onClick={() => void actions.remove(record)}
                  >
                    <Delete16Regular aria-hidden />
                  </IconAction>
                </span>
              </li>
            )
          })}
        </ul>
      </div>
    </Dialog>
  )
}
