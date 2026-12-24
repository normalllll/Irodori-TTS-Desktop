import { Dismiss12Regular } from '@fluentui/react-icons'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { TaskView } from '@/api/projects'
import { Popover } from '@/components/ui/popover'
import { formatProgress } from '@/features/start/format'
import {
  dismissResult,
  resultFor,
  skippedSummary,
  transcriptionSummary,
  useTranscriptionResults,
  type TranscriptionResult,
} from './transcription'

const STRIP =
  'mb-2 flex min-h-9 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-[12px] bg-accent-soft px-3.5 py-1.5 text-[12.5px] font-semibold text-accent-soft-fg'

/** How far a model download is, for the page that waits for it. */
export function useDownloadText(task: TaskView | undefined): string {
  const { t } = useTranslation()
  if (!task || task.kind === 'addon' || !task.total) return t('page_models.downloading_addon')
  // Download steps count megabytes.
  return t('page_models.downloading_models', {
    progress: formatProgress(task.step * 1e6, task.total * 1e6),
  })
}

export function DownloadStrip({ task }: { task: TaskView }) {
  const text = useDownloadText(task)
  return (
    <p role="status" className={`m-0 ${STRIP}`}>
      {text}
    </p>
  )
}

function FileGroup({ title, files }: { title: string; files: readonly string[] }) {
  if (!files.length) return null
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-bold text-muted">{title}</span>
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-[12.5px]">
        {files.map((file) => (
          <li key={file} className="break-all select-text">
            {file}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Skipped({ result }: { result: TranscriptionResult }) {
  const { t } = useTranslation()
  const text = skippedSummary(t, result)
  if (!text) return null
  return (
    <Popover
      aria-label={text}
      className="flex max-h-80 w-80 flex-col gap-3"
      trigger={
        <button
          type="button"
          className="border-0 bg-transparent p-0 text-[12.5px] font-bold text-accent-text underline"
        >
          {text}
        </button>
      }
    >
      <FileGroup title={t('page_models.skipped_unreadable')} files={result.unreadable} />
      <FileGroup title={t('page_models.skipped_present')} files={result.present} />
    </Popover>
  )
}

/** What the last transcription of this project brought, until it is dismissed. */
export function ResultStrip({ root }: { root: string }) {
  const { t } = useTranslation()
  const result = useTranscriptionResults((state) => resultFor(state.results, root))
  useEffect(() => {
    useTranscriptionResults.setState({ shown: root })
    return () => useTranscriptionResults.setState({ shown: null })
  }, [root])
  if (!result) return null
  return (
    <div role="status" className={STRIP}>
      <span className="min-w-0">{transcriptionSummary(t, result)}</span>
      <Skipped result={result} />
      <button
        type="button"
        aria-label={t('page_models.close')}
        onClick={() => dismissResult(root)}
        className="ml-auto flex size-6 shrink-0 items-center justify-center rounded-pill border-0 bg-transparent p-0 text-accent-soft-fg hover:bg-field/50"
      >
        <Dismiss12Regular aria-hidden />
      </button>
    </div>
  )
}
