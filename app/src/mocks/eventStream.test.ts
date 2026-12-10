import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test'
import { serveEvents, type EventClient } from './eventStream'
import { createTaskSimulator } from './taskSimulator'

function fakeClient(token: string) {
  const sent: string[] = []
  let disconnect = () => {}
  const client = {
    url: new URL(`ws://mock/events?token=${token}`),
    send: (data: string) => void sent.push(data),
    close: vi.fn(),
    addEventListener: (_: 'close', listener: () => void) => {
      disconnect = listener
    },
  } satisfies EventClient
  return { client, sent, disconnect: () => disconnect() }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('mock event stream', () => {
  const simulator = () => createTaskSimulator({ total: 40, stepSize: 10, interval: 100 })

  it('sends task events until the client disconnects', () => {
    const { client, sent, disconnect } = fakeClient('secret')
    serveEvents(client, simulator(), 'secret')
    vi.advanceTimersByTime(200)

    expect(sent.map((data) => JSON.parse(data).event)).toEqual(['running', 'progress'])
    disconnect()
    vi.advanceTimersByTime(500)
    expect(sent).toHaveLength(2)
  })

  it('refuses a client with another token', () => {
    const { client, sent } = fakeClient('wrong')
    serveEvents(client, simulator(), 'secret')
    vi.advanceTimersByTime(500)

    expect(client.close).toHaveBeenCalledWith(1008)
    expect(sent).toHaveLength(0)
  })
})
