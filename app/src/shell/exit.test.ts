import { beforeEach, describe, expect, it, mock } from 'bun:test'
import type { BusyState } from '@/api/settings'
import { createExitFlow, useExitStore, type ExitDependencies } from './exit'

const idle: BusyState = { busy: false, saves_on_stop: false }
const training: BusyState = { busy: true, saves_on_stop: true }

function flowWith(states: (BusyState | Error)[], extra: Partial<ExitDependencies> = {}) {
  const close = mock(async () => {})
  const stop = mock(async () => {})
  const busy = mock(async () => {
    const next = states.length > 1 ? states.shift()! : states[0]!
    if (next instanceof Error) throw next
    return next
  })
  const flow = createExitFlow({ busy, stop, close, wait: async () => {}, ...extra })
  return { flow, close, stop, busy }
}

beforeEach(() => useExitStore.setState({ phase: 'idle' }, true))

describe('closing the window', () => {
  it('closes at once when nothing runs', async () => {
    const { flow, close } = flowWith([idle])
    await flow.request()
    expect(close).toHaveBeenCalledTimes(1)
    expect(useExitStore.getState().phase).toBe('idle')
  })

  it('closes when there is no backend to ask', async () => {
    const { flow, close } = flowWith([new Error('gone')])
    await flow.request()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('asks while a task runs, once', async () => {
    const { flow, close, busy } = flowWith([training])
    await flow.request()
    await flow.request()
    expect(useExitStore.getState()).toEqual({ phase: 'asking', savesOnStop: true })
    expect(busy).toHaveBeenCalledTimes(1)
    expect(close).not.toHaveBeenCalled()
  })

  it('stops the task and closes when it has ended', async () => {
    const { flow, close, stop, busy } = flowWith([training, training, training, idle])
    await flow.request()
    await flow.stopAndQuit()
    expect(stop).toHaveBeenCalledTimes(1)
    expect(busy).toHaveBeenCalledTimes(4)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('asks again when the task cannot be stopped', async () => {
    const failure = new Error('no')
    const { flow, close } = flowWith([training], {
      stop: async () => {
        throw failure
      },
    })
    await flow.request()
    await flow.stopAndQuit()
    expect(useExitStore.getState()).toEqual({
      phase: 'asking',
      savesOnStop: true,
      error: failure,
    })
    expect(close).not.toHaveBeenCalled()
  })

  it('stays open when cancelled while the task winds down', async () => {
    const { flow, close } = flowWith([training], { wait: async () => flow.cancel() })
    await flow.request()
    await flow.stopAndQuit()
    expect(close).not.toHaveBeenCalled()
  })

  it('quits without stopping when asked to', async () => {
    const { flow, close, stop } = flowWith([training])
    await flow.request()
    await flow.quit()
    expect(stop).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledTimes(1)
  })
})
