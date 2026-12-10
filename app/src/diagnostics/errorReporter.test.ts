import { describe, expect, it, vi } from 'bun:test'
import { createErrorReporter, installErrorHandlers } from './errorReporter'

function setup({ ready = true, fail = false } = {}) {
  const send = vi.fn(async () => {
    if (fail) throw new Error('offline')
  })
  const log = vi.fn()
  let time = 0
  const report = createErrorReporter({
    isBackendReady: () => ready,
    send,
    log,
    now: () => time,
  })
  return { report, send, log, advance: (ms: number) => (time += ms) }
}

describe('error reporter', () => {
  it('sends the error to the backend in the body it expects', async () => {
    const { report, send, log } = setup()
    const error = new TypeError('bad value')
    await report('error', error)

    expect(send).toHaveBeenCalledWith({
      message: 'TypeError: bad value',
      stack: error.stack,
      url: window.location.href,
      kind: 'error',
    })
    expect(log).not.toHaveBeenCalled()
  })

  it('logs locally while the backend is down', async () => {
    const { report, send, log } = setup({ ready: false })
    await report('unhandledrejection', { code: 7 })

    expect(send).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('{"code":7}'))
  })

  it('logs locally when sending fails', async () => {
    const { report, log } = setup({ fail: true })
    await expect(report('error', 'boom')).resolves.toBeUndefined()
    expect(log).toHaveBeenCalledWith(expect.stringContaining('boom'))
  })

  it('reports a repeating error once per interval', async () => {
    const { report, send, advance } = setup()
    const error = new Error('loop')
    await report('error', error)
    await report('error', error)
    advance(5000)
    await report('error', error)

    expect(send).toHaveBeenCalledTimes(2)
  })

  it('receives uncaught errors and rejections', () => {
    const report = vi.fn<(kind: string, reason: unknown) => Promise<void>>(async () => {})
    const target = new EventTarget() as Window
    const uninstall = installErrorHandlers(report, target)
    const error = new Error('x')

    target.dispatchEvent(Object.assign(new Event('error'), { error, message: 'x' }))
    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: 'why' }))
    uninstall()
    target.dispatchEvent(Object.assign(new Event('error'), { error }))

    expect(report.mock.calls).toEqual([
      ['error', error],
      ['unhandledrejection', 'why'],
    ])
  })
})
