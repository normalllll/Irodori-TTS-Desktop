import { ArrowUndo16Regular } from '@fluentui/react-icons'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { historyAudioPath, type HistoryRecord, type LoraModel } from '@/api/generation'
import { apiErrorMessage } from '@/api/messages'
import { cn } from '@/components/ui/cn'
import { ContextMenu, MenuItem } from '@/components/ui/menu'
import { ModelAvatar } from '@/features/avatars/ModelAvatar'
import { recordAvatar, recordMeta, recordSummary, recordModelName } from './format'
import { HistoryDialog, recordsOfModel } from './HistoryDialog'
import { Panel, PANEL_TITLE } from './Panel'
import { PlayButton } from './PlayButton'
import { useLoraModels } from './queries'
import { ALL_MODELS, recordModelKey, recordModels } from './recordModels'
import { ModelFilter } from './ModelFilter'
import type { RecordActions } from './useRecordActions'

/** How many generations the column lists; the dialog has all of them. */
const RECENT = 12

function RecentRow({
  record,
  shown,
  actions,
  running,
  loraModels,
}: {
  record: HistoryRecord
  shown: boolean
  actions: RecordActions
  running: boolean
  loraModels: readonly LoraModel[]
}) {
  const { t } = useTranslation()
  const summary = recordSummary(record)
  const loraModel = recordModelName(t, record, loraModels)
  const row = (
    <li
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-card px-1 py-1 tight:leading-tight',
        shown ? 'bg-row-active' : 'data-popup-open:bg-fill',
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
          <ModelAvatar
            source={recordAvatar(record, loraModels, loraModel)}
            size={14}
            className="mr-1"
          />
          <span className="min-w-0 truncate" title={loraModel}>
            {loraModel}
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
  return (
    <ContextMenu trigger={row}>
      <MenuItem disabled={running} onClick={() => void actions.regenerate(record)}>
        {t('page_generate.generate_again')}
      </MenuItem>
      <MenuItem onClick={() => void actions.fillBack(record)}>
        {t('page_generate.fill_back')}
      </MenuItem>
      <MenuItem danger onClick={() => void actions.remove(record)}>
        {t('page_generate.delete')}
      </MenuItem>
    </ContextMenu>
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
  const loraModels = useLoraModels().data ?? []
  const [wanted, setWanted] = useState(ALL_MODELS)
  const all = records ?? []
  // The last record of the chosen LoRA model may be deleted: every LoRA model is shown again.
  const loraModel = all.some((record) => recordModelKey(t, record, loraModels) === wanted)
    ? wanted
    : ALL_MODELS
  const several = recordModels(t, all, loraModels).length > 1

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
          <ModelFilter
            records={all}
            loraModels={loraModels}
            value={loraModel}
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
          {recordsOfModel(t, all, loraModels, loraModel)
            .slice(0, RECENT)
            .map((record) => (
              <RecentRow
                key={record.id}
                record={record}
                shown={record.id === shownId}
                actions={actions}
                running={running}
                loraModels={loraModels}
              />
            ))}
        </ul>
      )}
      <HistoryDialog
        open={open}
        onOpenChange={setOpen}
        records={all}
        loraModel={loraModel}
        onLoraModelChange={setWanted}
        actions={actions}
        running={running}
      />
    </Panel>
  )
}
