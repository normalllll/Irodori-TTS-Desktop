import { useTranslation } from 'react-i18next'
import { TranscriptionModelFields } from '@/features/models/TranscriptionModels'
import { Card } from './parts'

/** The transcription models, the same choice as on the recordings page. */
export function TranscriptionCard() {
  const { t } = useTranslation()
  return (
    <Card title={t('page_models.transcription_models')}>
      <TranscriptionModelFields />
    </Card>
  )
}
