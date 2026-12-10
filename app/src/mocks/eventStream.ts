import type { TaskEvent } from '@/api/types'

/** The server's end of one `/events` socket. */
export interface EventClient {
  url: URL
  send: (data: string) => void
  close: (code?: number) => void
  addEventListener: (type: 'close', listener: () => void) => void
}

export interface EventSource {
  subscribe: (listener: (event: TaskEvent) => void) => () => void
}

/** Streams the events of `source` to a client that presents the token, until it disconnects. */
export function serveEvents(client: EventClient, source: EventSource, token: string): void {
  if (client.url.searchParams.get('token') !== token) {
    client.close(1008)
    return
  }
  const unsubscribe = source.subscribe((event) => client.send(JSON.stringify(event)))
  client.addEventListener('close', unsubscribe)
}
