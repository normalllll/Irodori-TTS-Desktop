import { describe, expect, it } from 'bun:test'
import type { TaskView } from '@/api/settings'
import type { TaskEvent } from '@/api/types'
import { begin, NO_DOWNLOADS, reduceDownload, seedFromTasks } from './downloadStore'

const event = (name: string, fields: Record<string, unknown> = {}): TaskEvent => ({
  task_id: 't',
  kind: 'models',
  event: name,
  ...fields,
})

const asked = begin(NO_DOWNLOADS, { a: 10, b: 20 })

describe('download events', () => {
  it('follows the model being fetched', () => {
    expect(reduceDownload(asked, event('progress', { item: 'b' })).current).toBe('b')
  })

  it('follows the compute environment, whose task is its own kind', () => {
    const started = begin(NO_DOWNLOADS, { pytorch: 2_754 })
    const running = reduceDownload(started, {
      ...event('progress', { item: 'pytorch', stage: 'unpack' }),
      kind: 'pytorch',
    })
    expect(running.current).toBe('pytorch')
    const failed = reduceDownload(running, {
      ...event('error', { message: 'no space' }),
      kind: 'pytorch',
    })
    expect(failed.failures).toEqual({ pytorch: 'no space' })
  })

  it('ignores other kinds of task', () => {
    expect(reduceDownload(asked, { ...event('progress', { item: 'a' }), kind: 'train' })).toBe(
      asked,
    )
  })

  it('keeps why a model failed, until it is asked for again', () => {
    const running = reduceDownload(asked, event('progress', { item: 'a' }))
    const failed = reduceDownload(running, event('error', { message: 'broken pipe' }))
    expect(failed.failures).toEqual({ a: 'broken pipe' })
    expect(failed.requested).toEqual({})
    expect(begin(failed, { a: 10 }).failures).toEqual({})
  })

  it('marks what was asked for as paused when stopped', () => {
    const running = reduceDownload(asked, event('progress', { item: 'a' }))
    expect(reduceDownload(running, event('cancelled')).paused).toEqual({ a: true, b: true })
  })

  it('keeps what was asked for between the tasks of a chain', () => {
    const done = reduceDownload(asked, event('result', { result: { status: 'completed' } }))
    expect(done.requested).toEqual({ a: 10, b: 20 })
  })
})

describe('after a restart', () => {
  const record = (status: string): TaskView =>
    ({ id: 'x', kind: 'resources', status, item: 'a', message: 'no space' }) as unknown as TaskView

  it('shows the failure of the newest download', () => {
    expect(seedFromTasks(NO_DOWNLOADS, [record('failed')]).failures).toEqual({ a: 'no space' })
    expect(seedFromTasks(NO_DOWNLOADS, [record('stopped')]).paused).toEqual({ a: true })
    expect(seedFromTasks(NO_DOWNLOADS, [record('completed')])).toBe(NO_DOWNLOADS)
  })
})
