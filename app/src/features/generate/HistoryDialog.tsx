import { ArrowSync16Regular, ArrowUndo16Regular, Delete16Regular } from '@fluentui/react-icons'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { historyAudioPath, type HistoryRecord, type LoraModel } from '@/api/generation'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogClose } from '@/components/ui/dialog'
import { cn } from '@/components/ui/cn'
import { TextField } from '@/components/ui/text-field'
import { ModelAvatar } from '@/features/avatars/ModelAvatar'
import { recordAvatar, recordSummary, recordModelName, timeAgo } from './format'
import { ExportNames } from './ExportNames'
import { useLoraModels } from './queries'
import { ALL_MODELS, recordModelKey } from './recordModels'
import { ModelFilter } from './ModelFilter'
import { PlayButton } from './PlayButton'
import type { RecordActions } from './useRecordActions'

/** Records of one LoRA model, or of every one for `ALL_MODELS`. */
export function recordsOfModel(
  t: TFunction,
  records: readonly HistoryRecord[],
  loraModels: readonly LoraModel[],
  loraModel: string,
): readonly HistoryRecord[] {
  if (loraModel === ALL_MODELS) return records
  return records.filter((record) => recordModelKey(t, record, loraModels) === loraModel)
}

/** Records whose text or model name holds every word of `filter`. */
export function filterRecords(
  records: readonly HistoryRecord[],
  filter: string,
  loraModelName: (record: HistoryRecord) => string,
): HistoryRecord[] {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  return records.filter((record) => {
    const haystack =
      `${record.request.text}\n${recordSummary(record)}\n${loraModelName(record)}`.toLowerCase()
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
  loraModel,
  onLoraModelChange,
  actions,
  running,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  records: readonly HistoryRecord[]
  /** The LoRA model whose records are listed, as the page's column has it. */
  loraModel: string
  onLoraModelChange: (loraModel: string) => void
  actions: RecordActions
  running: boolean
}) {
  const { t } = useTranslation()
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [deleting, setDeleting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const loraModels = useLoraModels().data ?? []
  const loraModelName = (record: HistoryRecord) => recordModelName(t, record, loraModels)
  const matching = (loraModelKey: string, text: string) =>
    filterRecords(recordsOfModel(t, records, loraModels, loraModelKey), text, loraModelName)
  const found = open ? matching(loraModel, filter) : []
  const filtered = filter.trim() !== '' || loraModel !== ALL_MODELS
  // Only rows on screen count: a record the filter hides, or one deleted meanwhile, is never
  // deleted unseen.
  const chosen = found.filter((record) => selected.has(record.id))
  const allChosen = chosen.length > 0 && chosen.length === found.length
  const everything = allChosen && chosen.length === records.length

  /** What the filters hide is no longer selected, also when it is shown again. */
  const keepShown = (loraModelKey: string, text: string) => {
    const shown = new Set(matching(loraModelKey, text).map((record) => record.id))
    setSelected((current) => new Set([...current].filter((id) => shown.has(id))))
  }

  const changeFilter = (value: string) => {
    setFilter(value)
    keepShown(loraModel, value)
  }

  const changeLoraModel = (value: string) => {
    onLoraModelChange(value)
    keepShown(value, filter)
  }

  const toggle = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const removeChosen = async () => {
    setDeleting(true)
    try {
      if (await actions.removeMany(chosen, everything)) setSelected(new Set())
    } finally {
      setDeleting(false)
    }
  }

  const exportChosen = async () => {
    setExporting(true)
    try {
      await actions.exportMany(chosen)
    } finally {
      setExporting(false)
    }
  }

  const changeOpen = (next: boolean) => {
    if (!next) setSelected(new Set())
    onOpenChange(next)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={changeOpen}
      title={t('page_generate.history_title')}
      className="w-[min(48rem,calc(100vw-2rem))]!"
      footer={
        <>
          {chosen.length > 0 && (
            <span className="mr-auto flex min-w-0 items-center gap-3 text-[12.5px] font-bold">
              <span className="truncate">
                {t('page_generate.selected_count', { count: chosen.length })}
              </span>
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                className="shrink-0 border-0 bg-transparent p-0 text-[12.5px] font-bold text-accent-text underline hover:text-accent-hover"
              >
                {t('page_generate.select_none')}
              </button>
            </span>
          )}
          {chosen.length > 0 && <ExportNames className="mr-1" />}
          {chosen.length > 0 && (
            <Button disabled={exporting} onClick={() => void exportChosen()}>
              {t('page_generate.export_count', { count: chosen.length })}
            </Button>
          )}
          {chosen.length > 0 && (
            <Button variant="destructive" disabled={deleting} onClick={() => void removeChosen()}>
              {t(everything ? 'page_generate.delete_count_all' : 'page_generate.delete_count', {
                count: chosen.length,
              })}
            </Button>
          )}
          <DialogClose render={<Button />}>{t('page_generate.close')}</DialogClose>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-2.5">
        {/* Room for the focus ring, which the scrolling box would clip. */}
        <div className="sticky top-0 z-10 flex min-w-0 items-center gap-2.5 bg-surface p-1 pl-2">
          <Checkbox
            aria-label={t('page_generate.select_all')}
            checked={allChosen}
            indeterminate={chosen.length > 0 && !allChosen}
            disabled={found.length === 0}
            onCheckedChange={(on) =>
              setSelected(on ? new Set(found.map((record) => record.id)) : new Set())
            }
          />
          <TextField
            aria-label={t('page_generate.filter')}
            placeholder={t('page_generate.filter')}
            value={filter}
            onChange={(event) => changeFilter(event.target.value)}
            className="min-w-0 flex-1"
          />
          <ModelFilter
            records={records}
            loraModels={loraModels}
            value={loraModel}
            onChange={changeLoraModel}
            className="w-44 shrink-0"
          />
          {filtered && (
            <span className="shrink-0 text-xs font-medium whitespace-nowrap text-muted">
              {t('page_generate.filtered_count', { shown: found.length, total: records.length })}
            </span>
          )}
        </div>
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
                className={cn(
                  'flex min-w-0 items-center gap-2.5 rounded-[12px] px-2 py-2',
                  selected.has(record.id) ? 'bg-accent-soft' : 'hover:bg-row-active',
                )}
              >
                <Checkbox
                  aria-label={t('page_generate.select_record')}
                  checked={selected.has(record.id)}
                  onCheckedChange={(on) => toggle(record.id, on)}
                />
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
                  <span className="flex max-w-full items-center gap-1 text-[11px] font-medium text-muted">
                    <ModelAvatar
                      source={recordAvatar(record, loraModels, loraModelName(record))}
                      size={14}
                    />
                    <span className="min-w-0 truncate">
                      {[
                        loraModelName(record),
                        t('page_generate.seconds', { seconds: record.duration.toFixed(1) }),
                        record.seed != null && t('page_generate.seed_value', { seed: record.seed }),
                        timeAgo(t, record.created),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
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
