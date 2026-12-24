import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test'
import type { TaskEvent } from '@/api/types'
import { createTaskSimulator } from '@/mocks/taskSimulator'
import { useTaskStore } from './tasks'

const apply = (event: string, fields: Record<string, unknown> = {}) =>
  useTaskStore.getState().apply({ task_id: 'a', kind: 'train', event, ...fields })

const task = () => useTaskStore.getState().tasks['a']

beforeEach(() => useTaskStore.setState({ tasks: {}, failures: [] }))

describe('task store', () => {
  it('follows a task through its events', () => {
    apply('stage', { message: 'loading' })
    expect(task()).toMatchObject({ status: 'running', step: 0, total: 0 })

    apply('progress', { step: 10, total: 40 })
    apply('saving', { step: 10 })
    expect(task()).toMatchObject({ status: 'saving', step: 10, total: 40 })

    apply('saved', { step: 10 })
    expect(task()?.status).toBe('running')

    apply('result', { result: {} })
    expect(task()).toBeUndefined()
  })

  it('stays stopping while the task saves and winds down', () => {
    apply('progress', { step: 10, total: 40 })
    useTaskStore.getState().setStatus('a', 'stopping')
    apply('saving', { step: 11 })
    apply('stopped', { step: 11 })
    expect(task()).toMatchObject({ status: 'stopping', step: 11 })
  })

  it('does not create a task for events about the worker or already finished tasks', () => {
    apply('sources', { sources: {} })
    apply('loaded', { process_id: 1 })
    apply('cancelled')
    expect(useTaskStore.getState().tasks).toEqual({})
  })

  it('shows a task as queued until its work starts', () => {
    apply('queued', { status: 'preparing', message: { key: 'tasks.preparing', params: {} } })
    expect(task()?.status).toBe('queued')

    apply('stage', { message: 'loading' })
    expect(task()?.status).toBe('running')
  })

  it('is stopping once the server says so', () => {
    apply('progress', { step: 10, total: 40 })
    apply('stopping', { status: 'stop_requested' })
    apply('progress', { step: 11, total: 40 })
    expect(task()).toMatchObject({ status: 'stopping', step: 11 })
  })

  it('keeps the stage the steps count', () => {
    apply('progress', { step: 100, total: 2754, stage: 'download' })
    apply('progress', { step: 0, total: 4300, stage: 'unpack' })
    expect(task()).toMatchObject({ stage: 'unpack', step: 0, total: 4300 })
    apply('progress', { step: 50 })
    expect(task()?.stage).toBe('unpack')
  })

  it('keeps the latest loss', () => {
    apply('running', { step: 0, total: 40 })
    expect(task()?.loss).toBeUndefined()
    apply('progress', { step: 10, total: 40, loss: 0.42 })
    apply('saving', { step: 10 })
    expect(task()?.loss).toBe(0.42)
  })

  it('keeps the message of a failed task as it was sent', () => {
    apply('progress', { step: 1, total: 2 })
    apply('error', { message: 'boom' })
    expect(task()).toBeUndefined()

    const message = { key: 'api.unknown_lora_model', params: { loraModel: 'yui' } }
    useTaskStore.getState().apply({ task_id: 'b', kind: 'train', event: 'error', message })
    useTaskStore.getState().apply({ task_id: 'c', kind: 'train', event: 'error', message: 5 })

    expect(useTaskStore.getState().failures).toEqual([
      { id: 'a', kind: 'train', message: 'boom' },
      { id: 'b', kind: 'train', message },
      { id: 'c', kind: 'train', message: '' },
    ])
  })
})

describe('task store with simulated events', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const run = (listener: (event: TaskEvent) => void) => {
    const simulator = createTaskSimulator({ total: 40, stepSize: 10, interval: 100 })
    const unsubscribe = simulator.subscribe((event) => {
      useTaskStore.getState().apply(event)
      listener(event)
    })
    return { simulator, unsubscribe }
  }

  it('shows progress and removes the finished task', () => {
    const steps: number[] = []
    const { unsubscribe } = run(() => {
      const current = useTaskStore.getState().tasks['mock-1']
      if (current) steps.push(current.step)
    })
    vi.advanceTimersByTime(500)
    unsubscribe()

    expect(Math.max(...steps)).toBe(40)
    expect(useTaskStore.getState().tasks).toEqual({})
  })

  it('removes a cancelled task', () => {
    const { simulator, unsubscribe } = run(() => {})
    vi.advanceTimersByTime(200)
    expect(Object.keys(useTaskStore.getState().tasks)).toEqual(['mock-1'])

    expect(simulator.cancel('mock-1')).toBe(true)
    expect(useTaskStore.getState().tasks).toEqual({})
    unsubscribe()
  })
})
