import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fileName, generationApi, type ParsedItem } from '@/api/generation'
import { apiErrorMessage, showApiError } from '@/api/messages'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose } from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'
import { Segmented } from '@/components/ui/segmented'
import { TextAreaField } from '@/components/ui/text-field'
import { pickFiles, pickFolder } from '@/platform/files'
import { batchSummary, itemProblem, parseRequest, usedColumns } from './batch'
import { ExportNames } from './ExportNames'
import { useGenerateStore, type BatchState } from './store'
import type { Batch } from './useBatch'

const PARSE_DELAY = 300

const COLUMN_LABELS = {
  voice_caption: 'page_generate.column_voice_caption',
  style_caption: 'page_generate.column_style_caption',
  file_name: 'page_generate.column_file_name',
} as const

function useDelayed<T>(value: T, delay: number): T {
  const [delayed, setDelayed] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return delayed
}

function Items({ items }: { items: readonly ParsedItem[] }) {
  const { t } = useTranslation()
  const columns = usedColumns(items)
  const problems = items.some((item) => item.problem)
  return (
    <div className="scrollbar-clear-corner max-h-[min(240px,30vh)] min-w-0 overflow-x-hidden overflow-y-auto rounded-card bg-fill">
      <table className="w-full table-fixed border-collapse text-left text-xs">
        <thead>
          <tr className="text-muted">
            <th className="w-10 py-1.5 pl-3 font-bold">#</th>
            <th className="py-1.5 pr-2 font-bold">{t('page_generate.column_text')}</th>
            {columns.map((column) => (
              <th key={column} className="w-[18%] truncate py-1.5 pr-2 font-bold">
                {t(COLUMN_LABELS[column])}
              </th>
            ))}
            {problems && (
              <th className="w-[28%] py-1.5 pr-3 font-bold">{t('page_generate.column_problem')}</th>
            )}
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => {
            const problem = itemProblem(t, item)
            return (
              <tr key={index} className="align-top">
                <td className="py-1.5 pl-3 text-muted">{item.row}</td>
                <td lang="ja" className="truncate py-1.5 pr-2" title={item.text}>
                  {item.text}
                </td>
                {columns.map((column) => (
                  <td key={column} className="truncate py-1.5 pr-2" title={item[column] ?? ''}>
                    {item[column]}
                  </td>
                ))}
                {problems && (
                  <td className="py-1.5 pr-3 font-bold break-words text-danger-text">{problem}</td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export function BatchDialog({
  open,
  onOpenChange,
  batch,
  ready,
  onStart,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  batch: Batch
  /** The page's settings are loaded and can be used. */
  ready: boolean
  onStart: (items: ParsedItem[]) => void
}) {
  const { t } = useTranslation()
  const input = useGenerateStore((state) => state.batch)
  const setBatch = useGenerateStore((state) => state.setBatch)
  const [exported, setExported] = useState<string | null>(null)

  const delayed = useDelayed(input.text, PARSE_DELAY)
  const request = parseRequest({ ...input, text: delayed })
  const parsed = useQuery({
    queryKey: ['generation', 'batch', request],
    queryFn: ({ signal }) => generationApi.parseBatch(request!, signal),
    enabled: open && request !== null,
    placeholderData: keepPreviousData,
    retry: false,
    gcTime: 0,
  })
  const items = request ? (parsed.data?.items ?? []) : []
  // Rows of the text as it was a moment ago are not started.
  const current = input.path !== null || delayed === input.text
  const startable = ready && current && !parsed.isFetching && parsed.data?.valid === true

  const choose = async () => {
    const paths = await pickFiles({
      filters: [{ name: t('page_generate.batch_files'), extensions: ['txt', 'csv', 'tsv'] }],
    })
    if (paths?.[0]) setBatch({ path: paths[0], taskId: null })
  }

  const exportResults = async () => {
    try {
      const folder = await pickFolder()
      if (!folder) return
      const { files } = await generationApi.exportRecords(
        batch.results.map((record) => record.id),
        folder,
      )
      setExported(t('page_generate.batch_exported', { count: files.length, folder }))
    } catch (error) {
      showApiError(t, t('page_generate.export_failed'), error)
    }
  }

  const status = {
    done: t('page_generate.batch_done', { count: batch.results.length }),
    stopped: t('page_generate.batch_stopped', { count: batch.results.length }),
    failed: t('page_generate.batch_failed', { count: batch.results.length }),
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('page_generate.batch_title')}
      description={t('page_generate.batch_uses_page')}
      className="w-[min(42rem,calc(100vw-2rem))]!"
      footer={
        <>
          <DialogClose render={<Button />}>{t('page_generate.close')}</DialogClose>
          {batch.running ? (
            <Button disabled={batch.stopping || !batch.started} onClick={() => void batch.stop()}>
              {t(batch.stopping ? 'page_generate.stopping' : 'page_generate.stop')}
            </Button>
          ) : (
            <>
              {batch.results.length > 0 && (
                <>
                  <ExportNames className="order-first mr-auto" />
                  <Button onClick={() => void exportResults()}>
                    {t('page_generate.batch_export')}
                  </Button>
                </>
              )}
              <Button
                variant="primary"
                disabled={!startable}
                onClick={() => {
                  setExported(null)
                  onStart(items)
                }}
              >
                {t('page_generate.batch_start')}
              </Button>
            </>
          )}
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {input.path === null ? (
            <Segmented<BatchState['format']>
              size="sm"
              aria-label={t('page_generate.batch_format')}
              value={input.format}
              disabled={batch.running}
              onValueChange={(format) => setBatch({ format, taskId: null })}
              options={[
                { value: 'lines', label: t('page_generate.batch_lines') },
                { value: 'csv', label: 'CSV' },
                { value: 'tsv', label: 'TSV' },
              ]}
              className="w-60"
            />
          ) : (
            <span className="min-w-0 truncate text-[13px] font-bold" title={input.path}>
              {t('page_generate.batch_imported', { name: fileName(input.path) })}
            </span>
          )}
          <span className="flex-1" />
          {input.path !== null && (
            <Button disabled={batch.running} onClick={() => setBatch({ path: null, taskId: null })}>
              {t('page_generate.batch_drop_file')}
            </Button>
          )}
          <Button disabled={batch.running} onClick={() => void choose()}>
            {t('page_generate.batch_import')}
          </Button>
        </div>
        {input.path === null && (
          <TextAreaField
            aria-label={t('page_generate.batch_text')}
            lang="ja"
            rows={4}
            placeholder={t(
              input.format === 'lines'
                ? 'page_generate.batch_hint_lines'
                : 'page_generate.batch_hint_table',
            )}
            value={input.text}
            disabled={batch.running}
            onChange={(event) => setBatch({ text: event.target.value, taskId: null })}
          />
        )}
        {parsed.error && request && (
          <p role="alert" className="m-0 text-xs break-words text-danger-text">
            {apiErrorMessage(t, parsed.error)}
          </p>
        )}
        {items.length > 0 && (
          <>
            <Items items={items} />
            <p className="m-0 text-xs font-bold text-muted">{batchSummary(t, items)}</p>
          </>
        )}
        {batch.running && (
          <div className="flex min-w-0 items-center gap-2.5">
            <Progress
              value={batch.percent}
              label={t('page_generate.batch_progress')}
              className="flex-1"
            />
            <span className="shrink-0 text-xs font-bold text-muted">
              {t('page_generate.batch_item', { index: batch.current, count: batch.count })}
            </span>
          </div>
        )}
        {batch.outcome && !batch.running && (
          <p role="status" className="m-0 text-xs font-bold break-words">
            {exported ?? status[batch.outcome]}
          </p>
        )}
        {batch.error && (
          <p role="alert" className="m-0 text-xs break-words text-danger-text">
            {batch.error}
          </p>
        )}
      </div>
    </Dialog>
  )
}
