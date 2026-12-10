import type { BackendEndpoint, TaskEvent } from './types'

export interface EventsOptions {
  onEvent: (event: TaskEvent) => void
  /** Called when a dropped connection is open again; events may have been missed. */
  onReconnect?: () => void
  WebSocketImpl?: typeof WebSocket
  minDelay?: number
  maxDelay?: number
}

export function eventsUrl({ baseUrl, token }: BackendEndpoint): string {
  const url = new URL('/events', baseUrl)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('token', token)
  return url.toString()
}

export function parseTaskEvent(data: unknown): TaskEvent | null {
  if (typeof data !== 'string') return null
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch {
    return null
  }
  if (typeof value !== 'object' || value === null) return null
  const { task_id, kind, event } = value as Record<string, unknown>
  if (typeof task_id !== 'string' || typeof kind !== 'string' || typeof event !== 'string') {
    return null
  }
  return value as TaskEvent
}

/** Follows `/events`, reconnecting with a growing delay until the returned function is called. */
export function connectEvents(endpoint: BackendEndpoint, options: EventsOptions): () => void {
  const {
    onEvent,
    onReconnect,
    WebSocketImpl = WebSocket,
    minDelay = 500,
    maxDelay = 10_000,
  } = options
  let socket: WebSocket
  let timer: ReturnType<typeof setTimeout> | undefined
  let delay = minDelay
  let wasOpen = false
  let closed = false

  const open = () => {
    socket = new WebSocketImpl(eventsUrl(endpoint))
    socket.addEventListener('open', () => {
      delay = minDelay
      if (wasOpen) onReconnect?.()
      wasOpen = true
    })
    socket.addEventListener('message', (message) => {
      const event = parseTaskEvent(message.data)
      if (event) onEvent(event)
    })
    socket.addEventListener('close', () => {
      if (closed) return
      timer = setTimeout(open, delay)
      delay = Math.min(delay * 2, maxDelay)
    })
  }

  open()

  return () => {
    closed = true
    clearTimeout(timer)
    socket.close()
  }
}
