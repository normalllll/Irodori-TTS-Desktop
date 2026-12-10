import { http, HttpResponse, ws } from 'msw'
import type { BackendEndpoint, BackendStatus, ClientError } from '@/api/types'
import { serveEvents } from './eventStream'
import { createTaskSimulator } from './taskSimulator'

export const MOCK_ENDPOINT: BackendEndpoint = {
  baseUrl: 'http://127.0.0.1:8765',
  token: 'mock-token',
}

const simulator = createTaskSimulator()
const events = ws.link('ws://127.0.0.1:8765/events')

const url = (path: string) => new URL(path, MOCK_ENDPOINT.baseUrl).toString()

const unauthorized = (request: Request) =>
  request.headers.get('Authorization') !== `Bearer ${MOCK_ENDPOINT.token}`

export const httpHandlers = [
  http.get(url('/v1/status'), ({ request }) => {
    if (unauthorized(request)) return new HttpResponse(null, { status: 401 })
    return HttpResponse.json<BackendStatus>({ version: '0.0.0-mock', ready: true })
  }),

  http.post(url('/v1/tasks/:id/cancel'), ({ request, params }) => {
    if (unauthorized(request)) return new HttpResponse(null, { status: 401 })
    const found = simulator.cancel(String(params.id))
    return new HttpResponse(null, { status: found ? 202 : 404 })
  }),

  http.post(url('/v1/diagnostics/client-error'), async ({ request }) => {
    if (unauthorized(request)) return new HttpResponse(null, { status: 401 })
    console.info('client error report', (await request.json()) as ClientError)
    return new HttpResponse(null, { status: 204 })
  }),
]

export const handlers = [
  ...httpHandlers,
  events.addEventListener('connection', ({ client }) =>
    serveEvents(client, simulator, MOCK_ENDPOINT.token),
  ),
]
