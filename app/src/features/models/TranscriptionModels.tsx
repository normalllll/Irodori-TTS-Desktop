import { Options16Regular } from '@fluentui/react-icons'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { resourceKeys, useAsr, type AsrResponse } from '@/api/resources'
import { Button } from '@/components/ui/button'
import { Popover } from '@/components/ui/popover'
import { Select } from '@/components/ui/select'
import { useSaveSettings } from '@/features/settings/useSaveSettings'
import { formatSize } from '@/features/start/format'
import { addonNeeded, cardFor } from '@/features/start/logic'
import { useDownloads } from '@/features/start/useDownloads'
import { confirmDownload, NO_CHECK, type NeededDownload } from './transcription'

type Backend = AsrResponse['backends'][number]

/** The transcription models as they are used now, and what choosing others does. Settings and
 * the recordings page show the same choice. */
function useTranscriptionModels() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { data: asr } = useAsr()
  const downloads = useDownloads()
  const save = useSaveSettings()

  /** Saves the choice; a model that is not installed is downloaded once the user agrees. */
  const choose = async (main: string, check: string, picked: string) => {
    const backend = asr?.backends.find((item) => item.key === picked)
    const missing = backend && !backend.ready ? backend : undefined
    if (missing) {
      const agreed = await confirmDownload(t, missing.missing as NeededDownload[])
      if (!agreed) return
    }
    if (await save({ asr: { main, check: check === main ? NO_CHECK : check } })) {
      void client.invalidateQueries({ queryKey: resourceKeys.asr })
      if (missing) await downloads.start([missing.key])
    }
  }
  return { asr, choose }
}

/** The main and the checking transcription model, with what each needs. */
export function TranscriptionModelFields() {
  const { t } = useTranslation()
  const { asr, choose } = useTranscriptionModels()
  if (!asr) return null
  const main = asr.use_main ?? asr.main
  const title = (key: string) => asr.backends.find((item) => item.key === key)?.title ?? key
  const detail = (item: Backend, part: 'main' | 'check') =>
    [
      ...(item.recommended_as === part ? [t('page_models.model_recommended')] : []),
      ...(item.recommended ? [] : [t('page_models.model_not_recommended')]),
      formatSize(item.size),
      t('page_models.model_vram', { size: cardFor(item.vram) }),
      t(
        item.ready
          ? 'page_models.model_installed'
          : item.models_ready
            ? 'page_models.model_addon_missing'
            : 'page_models.model_missing',
      ),
    ].join(' · ')
  const options = (part: 'main' | 'check') =>
    asr.backends.map((item) => ({
      value: item.key,
      label: item.title,
      detail: detail(item, part),
    }))
  // Nothing is installed, but only the add-on of this model is missing.
  const addon = asr.use_main === null && addonNeeded(asr)
  const waiting = asr.use_main !== null && asr.main !== asr.use_main
  return (
    <div className="flex flex-col gap-3">
      <Select
        label={t('page_models.main_model')}
        value={main}
        options={options('main')}
        onValueChange={(key) => void choose(key, asr.check, key)}
      />
      <Select
        label={t('page_models.check_model')}
        value={asr.use_check}
        options={[
          { value: NO_CHECK, label: t('page_models.check_off') },
          ...options('check').filter((option) => option.value !== main),
        ]}
        onValueChange={(key) => void choose(main, key, key)}
      />
      <p className="m-0 text-xs leading-relaxed text-balance text-muted">
        {asr.use_main === null
          ? addon
            ? t('page_models.addon_needed', {
                name: addon.title,
                size: formatSize(addon.bytes).replace(' ', '\u00a0'),
              })
            : t('page_models.no_transcription_model')
          : waiting
            ? t('page_models.model_waiting', { wanted: title(asr.main), used: title(main) })
            : t(
                asr.use_check === NO_CHECK
                  ? 'page_models.check_off_hint'
                  : 'page_models.check_hint',
              )}
      </p>
    </div>
  )
}

/** The choice of models beside the import button. */
export function TranscriptionModelsButton() {
  const { t } = useTranslation()
  return (
    <Popover
      aria-label={t('page_models.transcription_models')}
      className="w-80"
      trigger={
        <Button
          size="pill"
          aria-label={t('page_models.transcription_models')}
          title={t('page_models.transcription_models')}
          className="w-[34px] justify-center px-0"
        >
          <Options16Regular aria-hidden className="shrink-0" />
        </Button>
      }
    >
      <TranscriptionModelFields />
    </Popover>
  )
}
