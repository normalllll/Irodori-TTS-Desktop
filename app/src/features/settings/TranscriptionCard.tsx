import { useTranslation } from 'react-i18next'
import { deleteAsrModel, useAsr } from '@/api/resources'
import { TranscriptionModelFields } from '@/features/models/TranscriptionModels'
import { InstalledFiles } from './InstalledFiles'
import { Card } from './parts'

/** The transcription models, the same choice as on the recordings page. */
export function TranscriptionCard() {
  const { t } = useTranslation()
  const installed = useAsr().data?.backends.filter((model) => model.models_ready) ?? []
  return (
    <Card title={t('page_models.transcription_models')}>
      <TranscriptionModelFields />
      {installed.length > 0 && (
        <InstalledFiles
          label={t('page_settings.installed_transcription')}
          files={installed.map((model) => ({
            key: model.key,
            name: model.title,
            bytes: model.frees,
            consequence: [
              t('page_settings.delete_transcription_consequence'),
              ...(model.removes_addon ? [t('page_settings.delete_addon_consequence')] : []),
            ].join('\n'),
            remove: () => deleteAsrModel(model.key),
          }))}
        />
      )}
    </Card>
  )
}
