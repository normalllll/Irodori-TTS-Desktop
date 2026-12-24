import i18n from 'i18next'
import { beforeAll, describe, expect, it } from 'bun:test'
import { startI18n } from '@/i18n'
import { batchSummary, itemProblem, parseRequest, usedColumns } from './batch'
import { recordMeta, recordSummary, recordModelName, timeAgo } from './format'

describe('batch input', () => {
  beforeAll(async () => {
    startI18n()
    await i18n.changeLanguage('zh-CN')
  })

  const items = [
    { row: 1, text: 'あ', problem: null },
    { row: 2, text: '', file_name: 'a', problem: { key: 'batch.text_is_empty' } },
    {
      row: 3,
      text: 'う'.repeat(10),
      problem: { key: 'batch.text_too_long', params: { limit: 5000 } },
    },
  ]

  it('asks for a file by path and pasted text by its format', () => {
    expect(parseRequest({ text: ' \n', format: 'lines', path: null })).toBeNull()
    expect(parseRequest({ text: 'a,b', format: 'csv', path: null })).toEqual({
      text: 'a,b',
      format: 'csv',
    })
    expect(parseRequest({ text: 'x', format: 'tsv', path: 'C:\\a.txt' })).toEqual({
      path: 'C:\\a.txt',
      format: 'lines',
    })
  })

  it('words each problem and counts them', () => {
    expect(items.map((item) => itemProblem(i18n.t, item))).toEqual([
      null,
      '文本为空',
      '超过 5000 个字符',
    ])
    expect(batchSummary(i18n.t, items)).toBe('共 3 条，2 条有问题')
    expect(batchSummary(i18n.t, items.slice(0, 1))).toBe('共 1 条')
  })

  it('shows only the columns an item fills', () => {
    expect(usedColumns(items)).toEqual(['file_name'])
    expect(usedColumns(items.slice(0, 1))).toEqual([])
  })

  it('summarises a record by its model, length and age', () => {
    const text = '[gentle, reassuring]大丈夫だよ。<slow>ね</slow>[pause]'
    const now = Date.parse('2026-01-01T01:00:00Z')
    const record = {
      id: 'x',
      created: '2026-01-01T00:57:00Z',
      lora_model: 'sora',
      lora_model_id: 'r-1',
      audio: '',
      duration: 11.42,
      request: { text },
    }
    expect(recordSummary(record)).toBe('大丈夫だよ。ね')
    expect(timeAgo(i18n.t, record.created, now)).toBe('3 分钟前')
    expect(recordMeta(i18n.t, record)).toStartWith('11.4 秒 · ')
  })

  it('names the model of a record in the interface language', () => {
    const base = {
      id: 'x',
      created: '',
      lora_model: '',
      audio: '',
      duration: 1,
      request: { text: '' },
    }
    const name = (fields: object, loraModels: Parameters<typeof recordModelName>[2] = []) =>
      recordModelName(i18n.t, { ...base, ...fields }, loraModels)
    expect(name({ lora_model: '' })).toBe(i18n.t('page_generate.base_model'))
    expect(name({ request: { text: '', ref_wavs: ['a.wav'] } })).toBe('参考音频')
    expect(name({ request: { text: '', voice_caption: '低い声' } })).toBe('声音描述')
    const renamed = { id: 'r-1', name: 'yui', source: 'trained', created: '', state: 'completed' }
    expect(name({ lora_model: 'old name', lora_model_id: 'r-1' }, [renamed])).toBe('yui')
    expect(name({ lora_model: 'gone', lora_model_id: 'r-2' }, [renamed])).toBe('gone')
  })
})
