import { describe, expect, it } from 'bun:test'
import type { TaskView } from '@/api/settings'
import type { TaskEvent } from '@/api/types'
import { laneTasks, reduceTaskEvent } from '@/stores/tasks'
import { destinationOf, eventsFromTasks, percentOf } from './statusState'

type Tasks = Parameters<typeof reduceTaskEvent>[0]

const apply = (events: TaskEvent[]) => events.reduce<Tasks>(reduceTaskEvent, {})

const event = (task_id: string, name: string, fields: Record<string, unknown> = {}): TaskEvent => ({
  task_id,
  kind: 'train',
  event: name,
  ...fields,
})

const pickTask = (tasks: Tasks) => laneTasks(tasks)[0]

describe('what the status bar shows', () => {
  it('takes progress and loss from the events', () => {
    const task = pickTask(
      apply([
        event('a', 'running', { step: 0, total: 400 }),
        event('a', 'progress', { step: 100, total: 400, loss: 0.5 }),
      ]),
    )!
    expect(task).toMatchObject({ status: 'running', step: 100, total: 400, loss: 0.5 })
    expect(percentOf(task)).toBe(25)
  })

  it('keeps saying that a task is stopping', () => {
    const task = pickTask(apply([event('a', 'stopping'), event('a', 'progress', { step: 3 })]))
    expect(task?.status).toBe('stopping')
  })

  it('is idle once the task has ended', () => {
    expect(pickTask(apply([event('a', 'running'), event('a', 'result')]))).toBeUndefined()
  })

  it('prefers the task under way over a queued one', () => {
    const tasks = apply([event('a', 'running'), event('b', 'queued')])
    expect(pickTask(tasks)?.id).toBe('a')
  })

  it('shows the compute task and a download beside it', () => {
    const tasks = apply([
      event('d', 'running', { kind: 'models' }),
      event('a', 'running'),
      event('e', 'queued', { kind: 'import_models' }),
    ])
    expect(laneTasks(tasks).map((task) => task.id)).toEqual(['a', 'd'])
  })
})

describe('the page behind a task', () => {
  it('opens the owning page', () => {
    expect(destinationOf('train', 'p1')).toEqual({
      to: '/models',
      search: { model: 'project:p1', step: 'training' },
    })
    expect(destinationOf('initialize', 'p1')).toMatchObject({ search: { step: 'preprocess' } })
    expect(destinationOf('train')).toEqual({ to: '/models', search: {} })
    expect(destinationOf('resources')).toEqual({ to: '/start' })
    expect(destinationOf('batch')).toEqual({ to: '/generate' })
  })
})

describe('restoring tasks from the records', () => {
  const record = (id: string, status: string): TaskView =>
    ({ id, kind: 'train', status, step: 7, total: 10, loss: 0.3 }) as unknown as TaskView

  it('restores only what still runs and is not known yet', () => {
    const events = eventsFromTasks(
      [record('run', 'stop_requested'), record('old', 'completed'), record('seen', 'running')],
      { seen: true },
    )
    expect(events).toEqual([
      { task_id: 'run', kind: 'train', event: 'stopping', step: 7, total: 10, loss: 0.3 },
    ])
  })
})
