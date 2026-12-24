import { useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { showApiError, translateMessage } from '@/api/messages'
import { detectEnvironment, resourceKeys, type DownloadView } from '@/api/resources'
import { CheckRow, type CheckRowProps, type CheckState } from './CheckRow'
import { formatProgress, formatSize } from './format'
import { addonNeeded, asMessage, cardNeed, COMPUTE_KEY, modelState, type ModelState } from './logic'
import { useSettings, type SettingsResponse } from '@/api/settings'
import {
  DownloadSourceAddress,
  DownloadSourceSelect,
  PytorchSourceSelect,
  useDownloadSource,
  type PytorchSource,
} from '@/features/settings/DownloadSource'
import type { Downloads } from './useDownloads'

const TIERS = ['speech', 'recommended', 'optional'] as const

const MARKS: Record<ModelState, CheckState> = {
  installed: 'done',
  downloading: 'active',
  queued: 'pending',
  failed: 'failed',
  paused: 'warn',
  'too-large': 'warn',
  missing: 'pending',
}

function Panel({ title, meta, children }: { title: string; meta?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-1.5">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h2 className="m-0 text-base font-extrabold">{title}</h2>
        {meta && <span className="text-xs break-words text-muted">{meta}</span>}
      </header>
      {children}
    </section>
  )
}

function Computer({ downloads }: { downloads: Downloads }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const environment = downloads.environment.data
  const { summary, resources } = downloads

  const detect = async () => {
    try {
      queryClient.setQueryData(resourceKeys.environment, await detectEnvironment())
      await queryClient.invalidateQueries({ queryKey: resourceKeys.resources })
    } catch (error) {
      showApiError(t, t('page_start.detect_failed_title'), error)
    }
  }
  const redetect = { label: t('page_start.redetect'), onClick: () => void detect() }

  const gpu: CheckRowProps = { state: 'pending', title: t('page_start.gpu') }
  const disk: CheckRowProps = { state: 'pending', title: t('page_start.disk') }
  const path: CheckRowProps = { state: 'pending', title: t('page_start.path') }

  if (environment) {
    const { device, paths_too_long, card_memory_gb } = environment
    if (device.gpu) {
      gpu.state = 'done'
      gpu.value = card_memory_gb
        ? t('page_start.gpu_value', { name: device.gpu.name, size: card_memory_gb })
        : device.gpu.name
      gpu.detail = t('page_start.driver', {
        driver: device.gpu.driver,
        cuda: device.cuda ?? '—',
      })
    } else {
      gpu.state = 'failed'
      gpu.value = t('page_start.no_gpu')
      gpu.detail = t('page_start.no_gpu_hint')
      const reason: unknown = device.gpu_error
      gpu.problem = reason ? translateMessage(t, asMessage(reason)) : undefined
      gpu.action = redetect
    }
    path.state = paths_too_long.length > 0 ? 'warn' : 'done'
    if (paths_too_long.length > 0) {
      const long = paths_too_long[0]!
      path.value = t('page_start.path_length', { count: long.length })
      path.detail = (
        <>
          {t('page_start.path_too_long')}
          <span className="block break-all select-text">{long}</span>
        </>
      )
      path.action = redetect
    } else {
      path.detail = t('page_start.path_ok')
    }
  }
  if (resources.data) {
    const needed = summary?.neededBytes ?? 0
    const short = summary?.blockers.includes('disk') ?? false
    disk.state = short ? 'failed' : 'done'
    disk.value = t('page_start.free', { size: formatSize(resources.data.disk_free) })
    if (environment) {
      disk.detail = (
        <>
          {t('page_start.kept_in')}
          <span className="block break-all select-text">{environment.cache_root}</span>
        </>
      )
    }
    if (short) {
      disk.problem = t('page_start.disk_short', { size: formatSize(needed) })
      disk.action = redetect
    }
  }

  return (
    <Panel title={t('page_start.computer')}>
      <ul className="m-0 list-none p-0">
        <CheckRow {...gpu} />
        <CheckRow {...disk} />
        <CheckRow {...path} />
      </ul>
    </Panel>
  )
}

/** Stands in a sentence for the control that goes there. */
const SLOT = '\u0000'

function ComputeSource({ sources }: { sources: readonly PytorchSource[] }) {
  const { t } = useTranslation()
  const settings = useSettings().data?.settings
  if (!settings || sources.length === 0) return null
  // The choice stands where the language puts it; there may be no words on one side.
  const [before, after] = t('pytorch.download_from', { source: SLOT }).split(SLOT)
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-fg">
      {before?.trim()}
      <PytorchSourceSelect settings={settings} sources={sources} className="w-52" />
      {after?.trim()}
    </span>
  )
}

function ModelRow({ item, downloads }: { item: DownloadView; downloads: Downloads }) {
  const { t } = useTranslation()
  const { task, asr, environment, current, requested, failed, busy, rate } = downloads
  const memoryGb = environment.data?.card_memory_gb
  const state = modelState({
    item,
    asr: asr.data,
    memoryGb,
    downloading: task !== undefined,
    current,
    requested: Object.keys(requested),
    failed,
    paused: new Set(Object.keys(downloads.paused)),
  })
  // What is still to download, which can be less than the whole model.
  const size = formatSize(item.installed ? item.size : Math.min(item.size, item.missing_size))
  const backend = asr.data?.backends.find((candidate) => candidate.key === item.backend)
  const value =
    state === 'installed'
      ? t('page_start.downloaded', { size })
      : state === 'downloading'
        ? t('page_start.downloading')
        : state === 'queued'
          ? t('page_start.queued')
          : state === 'paused'
            ? t('page_start.paused', { size })
            : state === 'too-large'
              ? t('page_start.too_large', { size, need: cardNeed(item, asr.data) })
              : backend?.models_ready
                ? t('page_start.addon_missing', { size })
                : size

  const action =
    state === 'failed' || state === 'paused' || state === 'missing' || state === 'too-large'
      ? {
          label: t(
            state === 'failed'
              ? 'page_start.retry'
              : state === 'paused'
                ? 'page_start.resume'
                : 'page_start.download',
          ),
          onClick: () => void downloads.start([item.key]),
          disabled: busy,
          hint: busy ? t('page_start.wait_for_task') : undefined,
        }
      : undefined

  let progress: CheckRowProps['progress']
  if (state === 'downloading' && task) {
    const parts: string[] = []
    // The compute environment is checked and unpacked after its download.
    const stage = item.key === COMPUTE_KEY ? task.stage : undefined
    if (stage) parts.push(t(`pytorch.stage_${stage}`))
    if (task.total > 0) parts.push(formatProgress(task.step * 1e6, task.total * 1e6))
    if (rate && (!stage || stage === 'download')) {
      parts.push(t('page_start.rate', { rate: rate.toFixed(1) }))
    }
    progress = {
      percent: task.total > 0 ? Math.min(100, (task.step / task.total) * 100) : null,
      text: parts.join(' · '),
    }
  }

  // The compute environment can also come from wheel files fetched on another computer.
  const secondary =
    item.key === COMPUTE_KEY && action
      ? {
          label: t('pytorch.import'),
          onClick: () => void downloads.importCompute(),
          disabled: busy,
          hint: action.hint,
        }
      : undefined

  const failure = state === 'failed' ? downloads.failures[item.key] : undefined
  const reason = translateMessage(t, asMessage(item.reason))
  // The compute environment has download sites of its own, chosen on its row.
  const site = item.key === COMPUTE_KEY && !item.installed && (
    <ComputeSource sources={downloads.resources.data?.pytorch_sources ?? []} />
  )
  return (
    <CheckRow
      state={MARKS[state]}
      title={translateMessage(t, asMessage(item.title))}
      value={value}
      detail={reason}
      below={site || undefined}
      problem={failure !== undefined ? translateMessage(t, failure) : undefined}
      progress={progress}
      action={action}
      secondary={secondary}
    />
  )
}

/** Where the downloads below come from, beside them: a failed download suggests another. */
function Source({ settings }: { settings: SettingsResponse['settings'] }) {
  const { t } = useTranslation()
  const state = useDownloadSource(settings)
  return (
    <div className="mt-1 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[13px] font-bold">{t('page_settings.source')}</span>
        <DownloadSourceSelect state={state} className="w-60" />
      </div>
      <DownloadSourceAddress state={state} />
    </div>
  )
}

function Models({ downloads }: { downloads: Downloads }) {
  const { t } = useTranslation()
  const items = downloads.resources.data?.downloads ?? []
  const transcription = items.some((item) => item.backend && item.installed)
  const addon = addonNeeded(downloads.asr.data)
  const settings = useSettings().data?.settings
  return (
    <Panel title={t('page_start.models')} meta={t('page_start.models_meta')}>
      {settings && <Source settings={settings} />}
      {TIERS.map((tier) => {
        const group = items.filter((item) => item.tier === tier)
        if (group.length === 0) return null
        return (
          <div key={tier} className="mt-2 flex flex-col">
            <h3 className="m-0 text-xs font-bold text-fg-4">{t(`page_start.tier_${tier}`)}</h3>
            <ul className="m-0 list-none p-0">
              {group.map((item) => (
                <ModelRow key={item.key} item={item} downloads={downloads} />
              ))}
            </ul>
          </div>
        )
      })}
      {items.length > 0 && !transcription && (
        <p className="m-0 mt-2 text-xs leading-relaxed break-words text-muted">
          {addon
            ? t('page_start.addon_needed', { name: addon.title, size: formatSize(addon.bytes) })
            : t('page_start.no_transcription')}
        </p>
      )}
    </Panel>
  )
}

export function Checklist({ downloads }: { downloads: Downloads }) {
  return (
    <div className="grid grid-cols-1 items-start gap-x-12 gap-y-6 pt-2 min-[960px]:grid-cols-[340px_minmax(0,1fr)]">
      <Computer downloads={downloads} />
      <Models downloads={downloads} />
    </div>
  )
}
