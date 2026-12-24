import type { TFunction } from 'i18next'
import { BASE_MODEL, type HistoryRecord, type LoraModel } from '@/api/generation'
import { recordModelName } from './format'

/** The value of the filter that shows every record. */
export const ALL_MODELS = ''

/** What the records of one LoRA model have in common: the model, which may be deleted since, or for
 * the base model what gave it its voice. */
export function recordModelKey(
  t: TFunction,
  record: HistoryRecord,
  loraModels: readonly LoraModel[],
): string {
  return record.lora_model_id ?? `${BASE_MODEL}:${recordModelName(t, record, loraModels)}`
}

export interface RecordModel {
  key: string
  name: string
  count: number
  /** The model is no longer there; its name is the recorded one. */
  gone: boolean
}

/** The LoRA models of the records, the one used last first. */
export function recordModels(
  t: TFunction,
  records: readonly HistoryRecord[],
  loraModels: readonly LoraModel[],
): RecordModel[] {
  const found = new Map<string, RecordModel>()
  for (const record of records) {
    const key = recordModelKey(t, record, loraModels)
    const known = found.get(key)
    if (known) known.count += 1
    else
      found.set(key, {
        key,
        name: recordModelName(t, record, loraModels),
        count: 1,
        gone:
          !!record.lora_model_id &&
          !loraModels.some((loraModel) => loraModel.id === record.lora_model_id),
      })
  }
  return [...found.values()]
}
