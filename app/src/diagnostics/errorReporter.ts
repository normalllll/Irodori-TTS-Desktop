import type { ClientError } from '@/api/types'

export interface ErrorReporterOptions {
  isBackendReady: () => boolean
  send: (error: ClientError) => Promise<unknown>
  log: (message: string) => void
  now?: () => number
}

const REPEAT_WINDOW_MS = 5000

export function createErrorReporter({
  isBackendReady,
  send,
  log,
  now = Date.now,
}: ErrorReporterOptions) {
  // An error thrown on every frame or timer tick must not flood the log.
  const recent = new Map<string, number>()

  const writeLocally = (error: ClientError) =>
    log(`${error.kind} at ${error.url}: ${error.message}\n${error.stack}`)

  return async function report(kind: string, reason: unknown): Promise<void> {
    const error: ClientError = {
      message: reason instanceof Error ? `${reason.name}: ${reason.message}` : describe(reason),
      stack: (reason instanceof Error && reason.stack) || '',
      url: window.location.href,
      kind,
    }

    const key = `${error.message}\n${error.stack}`
    const time = now()
    for (const [seen, at] of recent) {
      if (time - at >= REPEAT_WINDOW_MS) recent.delete(seen)
    }
    if (recent.has(key)) return
    recent.set(key, time)

    if (isBackendReady()) {
      try {
        await send(error)
        return
      } catch {
        // Fall through to the local log.
      }
    }
    writeLocally(error)
  }
}

function describe(reason: unknown): string {
  if (typeof reason === 'string') return reason
  try {
    return JSON.stringify(reason) ?? String(reason)
  } catch {
    return String(reason)
  }
}

export type ErrorReporter = ReturnType<typeof createErrorReporter>

export function installErrorHandlers(report: ErrorReporter, target: Window = window): () => void {
  const onError = (event: ErrorEvent) => void report('error', event.error ?? event.message)
  const onRejection = (event: PromiseRejectionEvent) =>
    void report('unhandledrejection', event.reason)

  target.addEventListener('error', onError)
  target.addEventListener('unhandledrejection', onRejection)
  return () => {
    target.removeEventListener('error', onError)
    target.removeEventListener('unhandledrejection', onRejection)
  }
}
