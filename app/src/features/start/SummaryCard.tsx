import {
  Add16Filled,
  ArrowDownload16Filled,
  ArrowDownload24Filled,
  Checkmark24Filled,
  ErrorCircle24Filled,
  FolderOpen16Regular,
  Pause16Filled,
  Warning24Filled,
} from '@fluentui/react-icons'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { apiErrorMessage, showApiError, translateMessage } from '@/api/messages'
import { importBase, resourceKeys } from '@/api/resources'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Menu, MenuItem } from '@/components/ui/menu'
import { Progress } from '@/components/ui/progress'
import { pickFiles, pickFolder } from '@/platform/files'
import { formatProgress, formatRemaining, formatSize } from './format'
import { asMessage, overallProgress, type Summary } from './logic'
import type { Downloads } from './useDownloads'

const ICONS = {
  downloading: { className: 'bg-accent', icon: <ArrowDownload24Filled /> },
  ready: { className: 'bg-success-solid', icon: <Checkmark24Filled /> },
  missing: { className: 'bg-sound-dot', icon: <Warning24Filled /> },
  failed: { className: 'bg-danger-fg', icon: <ErrorCircle24Filled /> },
}

function ImportBaseMenu({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  const run = async (pick: () => Promise<string | null | undefined>) => {
    try {
      const path = await pick()
      if (!path) return
      await importBase(path)
      await queryClient.invalidateQueries({ queryKey: resourceKeys.resources })
    } catch (error) {
      showApiError(t, t('page_start.import_failed_title'), error)
    }
  }

  return (
    <Menu
      align="end"
      trigger={
        <Button size="pill" disabled={disabled}>
          <FolderOpen16Regular aria-hidden />
          {t('page_start.import')}
        </Button>
      }
    >
      <MenuItem onClick={() => void run(pickFolder)}>{t('page_start.import_folder')}</MenuItem>
      <MenuItem
        onClick={() =>
          void run(async () => {
            const filters = [{ name: 'safetensors', extensions: ['safetensors'] }]
            return (await pickFiles({ filters }))?.[0]
          })
        }
      >
        {t('page_start.import_file')}
      </MenuItem>
    </Menu>
  )
}

function Progressing({ downloads }: { downloads: Downloads }) {
  const { t } = useTranslation()
  const { task, resources, requested, current, rate } = downloads
  if (!task) return null
  const installed = new Set(
    resources.data?.downloads.filter((item) => item.installed).map((item) => item.key),
  )
  const { doneBytes, totalBytes } = overallProgress(task, requested, installed, current)
  const percent = totalBytes > 0 ? Math.min(100, (doneBytes / totalBytes) * 100) : null
  const parts: string[] = []
  if (totalBytes > 0) parts.push(formatProgress(doneBytes, totalBytes))
  if (rate) {
    parts.push(t('page_start.rate', { rate: rate.toFixed(1) }))
    if (totalBytes > doneBytes) {
      const left = formatRemaining(t, (totalBytes - doneBytes) / 1e6 / rate)
      parts.push(t('page_start.left', { left }))
    }
  }
  return (
    <div className="flex flex-col gap-1.5">
      <Progress value={percent} label={t('page_start.summary_downloading')} />
      <span className="text-[13px] font-bold" data-testid="download-progress">
        {parts.length > 0 ? parts.join(' · ') : t('page_start.preparing')}
      </span>
      <span className="text-xs break-words text-muted">{t('page_start.background_note')}</span>
    </div>
  )
}

function texts(t: ReturnType<typeof useTranslation>['t'], summary: Summary, downloads: Downloads) {
  const sizes = {
    needed: formatSize(summary.neededBytes),
    free: formatSize(summary.freeBytes),
  }
  if (summary.state === 'downloading') {
    const item = downloads.resources.data?.downloads.find((d) => d.key === downloads.current)
    return {
      title: t('page_start.summary_downloading'),
      text: item
        ? t('page_start.downloading_item', { name: translateMessage(t, asMessage(item.title)) })
        : t('page_start.preparing'),
    }
  }
  if (summary.state === 'ready') {
    return { title: t('page_start.summary_ready'), text: t('page_start.summary_ready_hint') }
  }
  const title =
    summary.state === 'failed'
      ? t('page_start.summary_failed')
      : t('page_start.summary_missing', { count: summary.open })
  const text =
    summary.keys.length > 0 ? t('page_start.summary_need', sizes) : t('page_start.summary_blocked')
  return { title, text }
}

/** What is still needed, and the one button that gets it; it stays above the checklist. */
export function SummaryCard({ downloads }: { downloads: Downloads }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { summary, busy, task, resources, start, pause } = downloads

  if (!summary) {
    return (
      <section className="shrink-0 rounded-panel bg-surface p-5 shadow-panel" aria-busy>
        <p role="status" className="m-0 text-[13px] font-bold break-words text-muted">
          {resources.error ? apiErrorMessage(t, resources.error) : t('page_start.checking')}
        </p>
      </section>
    )
  }

  const { title, text } = texts(t, summary, downloads)
  const icon = ICONS[summary.state]
  const downloading = summary.state === 'downloading'
  // A task of another kind has to end before a download can start.
  const waiting = busy && !downloading
  const label =
    summary.keys.length === 0
      ? t('page_start.download')
      : t(summary.state === 'failed' ? 'page_start.retry_download' : 'page_start.download_size', {
          size: formatSize(summary.neededBytes),
        })

  return (
    <section
      aria-label={t('page_start.summary_label')}
      data-state={summary.state}
      className="flex shrink-0 flex-col gap-3 rounded-panel bg-surface p-5 shadow-panel"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3">
        <span
          aria-hidden
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-pill text-2xl text-white',
            icon.className,
          )}
        >
          {icon.icon}
        </span>
        <div className="flex min-w-48 flex-1 flex-col gap-0.5">
          <h2 className="m-0 text-lg leading-7 font-extrabold break-words">{title}</h2>
          <p className="m-0 text-[13px] break-words text-muted">{text}</p>
          {waiting && summary.primary === 'download' && (
            <p className="m-0 text-xs font-bold break-words text-sound-raw">
              {t('page_start.wait_for_task')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {downloading ? (
            <Button size="pill" disabled={task?.status === 'stopping'} onClick={() => void pause()}>
              <Pause16Filled aria-hidden />
              {t('page_start.pause')}
            </Button>
          ) : (
            <>
              <ImportBaseMenu disabled={busy} />
              {summary.primary === 'create' ? (
                <Button
                  variant="primary"
                  size="pill"
                  onClick={() => void navigate({ to: '/models', search: { create: true } })}
                >
                  <Add16Filled aria-hidden />
                  {t('page_start.new_model')}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="pill"
                  disabled={busy || summary.keys.length === 0}
                  onClick={() => void start(summary.keys)}
                >
                  <ArrowDownload16Filled aria-hidden />
                  {label}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
      {downloading && <Progressing downloads={downloads} />}
    </section>
  )
}
