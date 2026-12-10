import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'bun:test'
import { emitTaskEvent, useTaskEvents, useTaskFollow } from './taskEvents'

const emit = (task_id: string, event: string, fields: Record<string, unknown> = {}) =>
  emitTaskEvent({ task_id, kind: 'train', event, ...fields })

describe('task events', () => {
  it('follows a task, including what happened before the follower came', () => {
    emit('follow-1', 'queued', { status: 'preparing' })
    emit('follow-1', 'progress', { step: 3, total: 10, loss: 0.5, lr: 1e-4 })

    const { result } = renderHook(() => useTaskFollow('follow-1'))
    expect(result.current).toEqual({
      step: 3,
      total: 10,
      loss: 0.5,
      lr: 1e-4,
      status: 'running',
      final: null,
    })

    act(() => emit('follow-1', 'stopping', { status: 'stop_requested' }))
    act(() => emit('follow-1', 'saving', { step: 4 }))
    expect(result.current).toMatchObject({ step: 4, status: 'stop_requested' })

    act(() => emit('follow-1', 'result', { result: { status: 'stopped' } }))
    expect(result.current.status).toBe('stopped')
    expect(result.current.final?.event).toBe('result')
  })

  it('has nothing to say about no task or an unknown one', () => {
    const none = renderHook(() => useTaskFollow(null))
    const unknown = renderHook(() => useTaskFollow('follow-unknown'))
    expect(none.result.current).toEqual({ final: null })
    expect(unknown.result.current).toEqual({ final: null })
  })

  it('passes every event to a listener until it unmounts', () => {
    const listener = vi.fn()
    const { unmount } = renderHook(() => useTaskEvents(listener, []))
    emit('follow-2', 'running')
    unmount()
    emit('follow-2', 'progress')
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
