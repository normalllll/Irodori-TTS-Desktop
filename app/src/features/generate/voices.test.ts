import { describe, expect, it } from 'bun:test'
import type { TFunction } from 'i18next'
import type { HistoryRecord, Voice } from '@/api/generation'
import { recordsOfVoice } from './HistoryDialog'
import { ALL_VOICES, recordVoices } from './recordVoices'
import { voiceSections } from './voiceSections'

const t = ((key: string) => key) as unknown as TFunction
const voice = (id: string, fields: Partial<Voice> = {}) =>
  ({ id, name: id, source: 'imported', state: 'available', ...fields }) as Voice
const record = (id: string, voiceId: string | null, name = voiceId) =>
  ({ id, voice_id: voiceId, voice: name, request: { text: id } }) as unknown as HistoryRecord

describe('the voices of the history', () => {
  const voices = [voice('sora', { name: 'Sora' })]
  const records = [
    record('1', 'gone', 'Old name'),
    record('2', 'sora', 'Name then'),
    record('3', 'gone', 'Old name'),
    record('4', null, 'default'),
  ]

  it('names a deleted model as its records do', () => {
    const [gone, sora] = recordVoices(t, records, voices)
    expect(gone).toMatchObject({ key: 'gone', name: 'Old name', count: 2, gone: true })
    expect(sora).toMatchObject({ key: 'sora', name: 'Sora', count: 1, gone: false })
  })

  it('lists the records of one voice, also of one without a model', () => {
    const ids = (key: string) => recordsOfVoice(t, records, voices, key).map((item) => item.id)
    expect(ids('gone')).toEqual(['1', '3'])
    expect(ids(ALL_VOICES)).toEqual(['1', '2', '3', '4'])
    const base = recordVoices(t, records, voices).find((item) => item.key.startsWith('default'))!
    expect(ids(base.key)).toEqual(['4'])
  })
})

describe('the parts of the voice list', () => {
  const voices = [
    voice('run-1', { name: 'Run 1', source: 'trained', project_id: 'a', project_name: 'Aoi' }),
    voice('run-2', { name: 'Run 1', source: 'trained', project_id: 'b', project_name: 'Beni' }),
    voice('kaede'),
  ]
  const ids = (
    query: string,
    groups = { groups: [] as { id: string; name: string }[], members: {} },
  ) =>
    voiceSections(t, voices, groups, query).map((part) => [
      part.id,
      part.voices.map((item) => item.id),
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
