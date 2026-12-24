import { useTranslation } from 'react-i18next'
import type { HistoryRecord, LoraModel } from '@/api/generation'
import { Select } from '@/components/ui/select'
import { ALL_MODELS, recordModels } from './recordModels'

/** Chooses the LoRA model whose generations are listed. */
export function ModelFilter({
  records,
  loraModels,
  value,
  onChange,
  className,
}: {
  records: readonly HistoryRecord[]
  loraModels: readonly LoraModel[]
  value: string
  onChange: (value: string) => void
  className?: string
}) {
  const { t } = useTranslation()
  return (
    <Select
      aria-label={t('page_generate.filter_model')}
      className={className}
      value={value}
      onValueChange={onChange}
      options={[
        { value: ALL_MODELS, label: t('page_generate.all_models') },
        ...recordModels(t, records, loraModels).map((loraModel) => ({
          value: loraModel.key,
          label: loraModel.name,
          detail: t(
            loraModel.gone ? 'page_generate.model_records_gone' : 'page_generate.model_records',
            {
              count: loraModel.count,
            },
          ),
        })),
      ]}
    />
  )
}
