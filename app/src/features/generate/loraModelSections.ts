import type { TFunction } from 'i18next'
import type { LoraModel } from '@/api/generation'
import type { ModelGroups } from '@/api/modelGroups'
import { matchesSearch } from '@/features/models/listing'

export interface LoraModelSection {
  id: string
  label: string
  loraModels: LoraModel[]
}

/** The models a search finds, by the user's categories, then those in none: trained here and
 * imported. A trained model is where its project is. */
export function loraModelSections(
  t: TFunction,
  loraModels: readonly LoraModel[],
  { groups, members }: ModelGroups,
  query: string,
): LoraModelSection[] {
  const found = loraModels.filter((loraModel) =>
    matchesSearch(`${loraModel.name}\n${loraModel.project_name ?? ''}`, query),
  )
  const groupOf = (loraModel: LoraModel) =>
    members[(loraModel.source === 'trained' ? loraModel.project_id : loraModel.id) ?? ''] ?? null
  const rest = found.filter((loraModel) => groupOf(loraModel) === null)
  return [
    ...groups.map((group) => ({
      id: group.id,
      label: group.name,
      loraModels: found.filter((loraModel) => groupOf(loraModel) === group.id),
    })),
    {
      id: 'trained',
      label: t('page_generate.lora_models_trained'),
      loraModels: rest.filter((loraModel) => loraModel.source === 'trained'),
    },
    {
      id: 'imported',
      label: t('page_generate.lora_models_imported'),
      loraModels: rest.filter((loraModel) => loraModel.source === 'imported'),
    },
  ].filter((section) => section.loraModels.length > 0)
}
