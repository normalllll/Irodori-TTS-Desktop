import { ArrowDownload16Filled, FolderOpen16Regular } from '@fluentui/react-icons'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { showApiError } from '@/api/messages'
import { repairResources, verifyResources } from '@/api/resources'
import { useSettings, type SettingsResponse } from '@/api/settings'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { Select } from '@/components/ui/select'
import { StatusPill } from '@/components/ui/status-pill'
import { TextField } from '@/components/ui/text-field'
import { useDownloads } from '@/features/start/useDownloads'
import { revealPath } from '@/platform/files'
import { isHttpAddress } from './logic'
import { Card, PathText, Row } from './parts'
import { useSaveSettings } from './useSaveSettings'

type Source = 'huggingface' | 'hf_mirror' | 'modelscope' | 'custom'

const SOURCES: Source[] = ['huggingface', 'hf_mirror', 'modelscope', 'custom']

/** Where models are downloaded from; a custom source needs its address before it counts. */
function DownloadSource({ settings }: { settings: SettingsResponse['settings'] }) {
  const { t } = useTranslation()
  const save = useSaveSettings()
  const [chosen, setChosen] = useState<Source | null>(null)
  const [typed, setTyped] = useState<string | null>(null)
  const source = chosen ?? (settings.download_source as Source)
  const address = typed ?? settings.download_endpoint
  const valid = isHttpAddress(address)

  const choose = async (value: Source) => {
    setChosen(value)
    if (value === 'custom' && !isHttpAddress(settings.download_endpoint)) return
    await save({ download_source: value })
    setChosen(null)
  }

  const saveAddress = async () => {
    if (!valid) return
    await save({ download_source: 'custom', download_endpoint: address.trim() })
    setChosen(null)
    setTyped(null)
  }

  return (
    <>
      <Row label={t('page_settings.source')} hint={t('page_settings.source_hint')}>
        <Select
          aria-label={t('page_settings.source')}
          className="w-56"
          value={source}
          onValueChange={(value) => void choose(value)}
          options={SOURCES.map((value) => ({ value, label: t(`page_settings.source_${value}`) }))}
        />
      </Row>
      {source === 'custom' && (
        <form
          className="flex flex-wrap items-start gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void saveAddress()
          }}
        >
          <TextField
            className="min-w-56 flex-1"
            aria-label={t('page_settings.source_address')}
            placeholder="https://"
            value={address}
            onChange={(event) => setTyped(event.target.value)}
            error={address && !valid ? t('page_settings.source_invalid') : undefined}
          />
          <Button type="submit" size="pill" disabled={!valid}>
            {t('page_settings.source_save')}
          </Button>
        </form>
      )}
    </>
  )
}

export function ModelFilesCard() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const downloads = useDownloads()
  const settings = useSettings().data?.settings
  const resources = downloads.resources.data
  const environment = downloads.environment.data
  const summary = downloads.summary

  const run = async (action: () => Promise<unknown>) => {
    try {
      await action()
    } catch (error) {
      showApiError(t, t('page_settings.action_failed'), error)
    }
  }

  const download = async () => {
    if (!summary) return
    await downloads.start(summary.keys)
    await navigate({ to: '/start' })
  }

  const repair = async () => {
    const confirmed = await confirm({
      title: t('page_settings.repair_title'),
      description: t('page_settings.repair_message'),
      confirmLabel: t('page_settings.repair'),
    })
    if (confirmed) await run(repairResources)
  }

  const missing = resources !== undefined && !resources.speech_ready

  return (
    <Card
      title={t('page_settings.model_files')}
      actions={
        resources && (
          <StatusPill tone={missing ? 'warn' : 'ok'}>
            {t(missing ? 'page_settings.files_missing' : 'page_settings.files_ready')}
          </StatusPill>
        )
      }
    >
      <Row label={t('page_settings.version')}>
        <ul className="m-0 flex list-none flex-col items-end gap-0.5 p-0 text-[13px]">
          {resources?.bases.map((base) => (
            <li key={base.id} className="text-right break-all">
              <span className="font-bold">{base.name}</span>{' '}
              <span className="text-muted select-text" title={base.revision ?? undefined}>
                {base.revision ? base.revision.slice(0, 12) : t('page_settings.imported')}
              </span>
            </li>
          ))}
          {resources?.bases.length === 0 && (
            <li className="text-muted">{t('page_settings.not_installed')}</li>
          )}
        </ul>
      </Row>
      <Row
        label={t('page_settings.cache')}
        hint={environment && <PathText>{environment.cache_root}</PathText>}
      >
        <Button
          disabled={!environment}
          onClick={() => void run(() => revealPath(environment!.cache_root))}
        >
          <FolderOpen16Regular aria-hidden />
          {t('page_settings.open_folder')}
        </Button>
      </Row>
      {settings && <DownloadSource settings={settings} />}
      <div className="flex flex-wrap items-center gap-2 border-t border-fill-strong pt-2.5">
        {missing && (
          <Button
            variant="primary"
            disabled={downloads.busy || !summary?.keys.length}
            onClick={() => void download()}
          >
            <ArrowDownload16Filled aria-hidden />
            {t('page_settings.download_models')}
          </Button>
        )}
        <Button disabled={downloads.busy || missing} onClick={() => void run(verifyResources)}>
          {t('page_settings.verify')}
        </Button>
        <Button disabled={downloads.busy || missing} onClick={() => void repair()}>
          {t('page_settings.repair')}
        </Button>
        {downloads.busy && (
          <span className="text-xs break-words text-muted">{t('page_settings.busy')}</span>
        )}
      </div>
    </Card>
  )
}
