import { describe, expect, test } from 'bun:test'
import type { LoraModel } from '@/api/loraModels'
import type { ProjectSummary, TaskView } from '@/api/projects'
import { matchesSearch, sortProjects, sortLoraModels } from './listing'

const project = (id: string, name: string, updated: string, count = 3): ProjectSummary => ({
  id,
  name,
  root: `C:\\p\\${id}`,
  created: '2026-01-01T00:00:00+00:00',
  updated,
  count,
  included: count,
  duration: 0,
  needs_review: 0,
  initialized: false,
  busy: false,
})

describe('model search', () => {
  test('reads katakana as hiragana and folds width and case', () => {
    expect(matchesSearch('カズマ・テスト（サンプル）', 'かずま')).toBe(true)
    expect(matchesSearch('カズマ', 'ｶｽﾞﾏ')).toBe(true)
    expect(matchesSearch('Demo Voice', 'demo voi')).toBe(true)
    expect(matchesSearch('サクラ・テスト', 'かずま')).toBe(false)
    expect(matchesSearch('サクラ', '  ')).toBe(true)
  })
})

describe('model order', () => {
  const projects = [
    project('a', 'ミヒロ', '2026-12-10T00:00:00+00:00'),
    project('b', 'カズマ', '2026-12-12T00:00:00+00:00'),
    project('c', 'アカネ', '2026-12-11T00:00:00+00:00', 0),
  ]
  const trained = new Map([
    ['a', { step: 2438 }],
    ['b', { step: 3500 }],
  ])
  const ids = (list: { id: string }[]) => list.map((item) => item.id)

  test('by recent change, name and steps', () => {
    expect(ids(sortProjects(projects, 'recent', trained, []))).toEqual(['b', 'c', 'a'])
    expect(ids(sortProjects(projects, 'name', trained, []))).toEqual(['c', 'b', 'a'])
    expect(ids(sortProjects(projects, 'steps', trained, []))).toEqual(['b', 'a', 'c'])
  })

  test('by status puts a project that is training first', () => {
    const task = { kind: 'train', status: 'running', project: 'C:\\p\\c', step: 1, total: 10 }
    const tasks = [task as unknown as TaskView]
    expect(ids(sortProjects(projects, 'status', trained, tasks))).toEqual(['c', 'b', 'a'])
    expect(ids(sortProjects(projects, 'status', trained, []))).toEqual(['b', 'a', 'c'])
  })

  test('imported models by recency, name or steps', () => {
    const loraModel = (id: string, name: string, created: string, step: number | null) =>
      ({ id, name, created, step, source: 'imported', state: 'available' }) as LoraModel
    const loraModels = [
      loraModel('x', 'Zeta', '2026-01-02', null),
      loraModel('y', 'Alpha', '2026-01-01', 500),
    ]
    expect(ids(sortLoraModels(loraModels, 'recent'))).toEqual(['x', 'y'])
    expect(ids(sortLoraModels(loraModels, 'name'))).toEqual(['y', 'x'])
    expect(ids(sortLoraModels(loraModels, 'steps'))).toEqual(['y', 'x'])
  })
})
