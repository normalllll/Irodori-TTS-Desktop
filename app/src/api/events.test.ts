import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test'
import { connectEvents, eventsUrl } from './events'

class FakeSocket extends EventTarget {
  static sockets: FakeSocket[] = []
  closed = false

  constructor(readonly url: string) {
    super()
    FakeSocket.sockets.push(this)
  }

  close() {
    this.closed = true
    this.dispatchEvent(new Event('close'))
  }

  receive(data: string) {
    this.dispatchEvent(new MessageEvent('message', { data }))
  }
}

const endpoint = { baseUrl: 'http://127.0.0.1:9', token: 'a b' }
const latest = () => FakeSocket.sockets.at(-1)!

beforeEach(() => {
  vi.useFakeTimers()
  FakeSocket.sockets = []
})
afterEach(() => vi.useRealTimers())

describe('events connection', () => {
  const connect = () => {
    const onEvent = vi.fn()
    const onReconnect = vi.fn()
    const close = connectEvents(endpoint, {
      onEvent,
      onReconnect,
      WebSocketImpl: FakeSocket as unknown as typeof WebSocket,
    })
    return { onEvent, onReconnect, close }
  }

  it('passes the token in the address', () => {
    expect(eventsUrl(endpoint)).toBe('ws://127.0.0.1:9/events?token=a+b')
  })

  it('delivers task events and ignores other messages', () => {
    const { onEvent, close } = connect()
    latest().receive('not json')
    latest().receive('{"event":"progress"}')
    latest().receive('{"task_id":"a","kind":"train","event":"progress","step":1}')

    expect(onEvent.mock.calls).toEqual([
      [{ task_id: 'a', kind: 'train', event: 'progress', step: 1 }],
    ])
    close()
  })

  it('reconnects with a growing delay until closed', () => {
    const { onReconnect, close } = connect()
    latest().dispatchEvent(new Event('open'))
    latest().close()
    vi.advanceTimersByTime(500)
    expect(FakeSocket.sockets).toHaveLength(2)

    latest().close()
    vi.advanceTimersByTime(500)
    expect(FakeSocket.sockets).toHaveLength(2)
    vi.advanceTimersByTime(500)
    expect(FakeSocket.sockets).toHaveLength(3)

    latest().dispatchEvent(new Event('open'))
    expect(onReconnect).toHaveBeenCalledOnce()

    close()
    vi.advanceTimersByTime(60_000)
    expect(FakeSocket.sockets).toHaveLength(3)
    expect(latest().closed).toBe(true)
  })
})
