import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SettingsResponse } from '@/api/settings'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Select } from '@/components/ui/select'
import { TextField } from '@/components/ui/text-field'
import { isHttpAddress } from './logic'
import { useSaveSettings } from './useSaveSettings'

export type Source = 'huggingface' | 'hf_mirror' | 'modelscope' | 'custom'

export const SOURCES: Source[] = ['huggingface', 'hf_mirror', 'modelscope', 'custom']

type Settings = SettingsResponse['settings']

/**
 * The download source setting, shared by Settings and the Start page: both read and write the
 * same settings, so a change on one shows on the other. A custom source is saved only once its
 * address is valid; until then the address field shows.
 */
export function useDownloadSource(settings: Settings) {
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

  return { source, address, valid, choose, saveAddress, setAddress: setTyped }
}

export type DownloadSourceState = ReturnType<typeof useDownloadSource>

export function DownloadSourceSelect({
  state,
  className,
}: {
  state: DownloadSourceState
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <Select
      aria-label={t('page_settings.source')}
      className={className}
      value={state.source}
      onValueChange={(value) => void state.choose(value)}
      options={SOURCES.map((value) => ({ value, label: t(`page_settings.source_${value}`) }))}
    />
  )
}

/** The custom source's address, while the custom source is chosen. */
export function DownloadSourceAddress({
  state,
  className,
}: {
  state: DownloadSourceState
  className?: string
}) {
  const { t } = useTranslation()
  if (state.source !== 'custom') return null
  return (
    <form
      className={cn('flex flex-wrap items-start gap-2', className)}
      onSubmit={(event) => {
        event.preventDefault()
        void state.saveAddress()
      }}
    >
      <TextField
        className="min-w-56 flex-1"
        aria-label={t('page_settings.source_address')}
        placeholder="https://"
        value={state.address}
        onChange={(event) => state.setAddress(event.target.value)}
        error={state.address && !state.valid ? t('page_settings.source_invalid') : undefined}
      />
      <Button type="submit" size="pill" disabled={!state.valid}>
        {t('page_settings.source_save')}
      </Button>
    </form>
  )
}

export interface PytorchSource {
  key: string
  host: string
}

/** The site PyTorch downloads from first; the others follow when it fails. A site this
 * version has no name for is shown by its host. */
export function PytorchSourceSelect({
  settings,
  sources,
  className,
}: {
  settings: Settings
  sources: readonly PytorchSource[]
  className?: string
}) {
  const { t } = useTranslation()
  const save = useSaveSettings()
  return (
    <Select
      aria-label={t('page_settings.pytorch_source')}
      className={className}
      value={settings.pytorch_source}
      onValueChange={(value) => void save({ pytorch_source: value })}
      options={sources.map(({ key, host }) => ({
        value: key,
        label: t(`pytorch.source_${key}`, { defaultValue: host }),
      }))}
    />
  )
}
