import { describe, expect, it } from 'bun:test'
import type { TFunction } from 'i18next'
import type { HistoryRecord, LoraModel } from '@/api/generation'
import { recordsOfModel } from './HistoryDialog'
import { ALL_MODELS, recordModels } from './recordModels'
import { loraModelSections } from './loraModelSections'

const t = ((key: string) => key) as unknown as TFunction
const loraModel = (id: string, fields: Partial<LoraModel> = {}) =>
  ({ id, name: id, source: 'imported', state: 'available', ...fields }) as LoraModel
const record = (id: string, loraModelId: string | null, name = loraModelId) =>
  ({
    id,
    lora_model_id: loraModelId,
    lora_model: name,
    request: { text: id },
  }) as unknown as HistoryRecord

describe('the models of the history', () => {
  const loraModels = [loraModel('sora', { name: 'Sora' })]
  const records = [
    record('1', 'gone', 'Old name'),
    record('2', 'sora', 'Name then'),
    record('3', 'gone', 'Old name'),
    record('4', null, 'default'),
  ]

  it('names a deleted model as its records do', () => {
    const [gone, sora] = recordModels(t, records, loraModels)
    expect(gone).toMatchObject({ key: 'gone', name: 'Old name', count: 2, gone: true })
    expect(sora).toMatchObject({ key: 'sora', name: 'Sora', count: 1, gone: false })
  })

  it('lists the records of one LoRA model, and those of the base model', () => {
    const ids = (key: string) => recordsOfModel(t, records, loraModels, key).map((item) => item.id)
    expect(ids('gone')).toEqual(['1', '3'])
    expect(ids(ALL_MODELS)).toEqual(['1', '2', '3', '4'])
    const base = recordModels(t, records, loraModels).find((item) =>
      item.key.startsWith('default'),
    )!
    expect(ids(base.key)).toEqual(['4'])
  })
})

describe('the parts of the list of LoRA models', () => {
  const loraModels = [
    loraModel('run-1', { name: 'Run 1', source: 'trained', project_id: 'a', project_name: 'Aoi' }),
    loraModel('run-2', { name: 'Run 1', source: 'trained', project_id: 'b', project_name: 'Beni' }),
    loraModel('kaede'),
  ]
  const ids = (
    query: string,
    groups = { groups: [] as { id: string; name: string }[], members: {} },
  ) =>
    loraModelSections(t, loraModels, groups, query).map((part) => [
      part.id,
      part.loraModels.map((item) => item.id),
    ])

  it('finds models by the name of their project', () => {
    expect(ids('')).toEqual([
      ['trained', ['run-1', 'run-2']],
      ['imported', ['kaede']],
    ])
    expect(ids('beni')).toEqual([['trained', ['run-2']]])
    expect(ids('nothing')).toEqual([])
  })

  it('puts a trained model in the category of its project', () => {
    const groups = {
      groups: [
        { id: 'g', name: 'Work' },
        { id: 'empty', name: 'Empty' },
      ],
      members: { b: 'g', kaede: 'g', 'run-1': 'g' },
    }
    expect(ids('', groups)).toEqual([
      ['g', ['run-2', 'kaede']],
      ['trained', ['run-1']],
    ])
  })
})
