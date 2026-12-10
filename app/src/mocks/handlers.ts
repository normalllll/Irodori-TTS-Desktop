import { http, HttpResponse, ws } from 'msw'
import type { BackendStatus, ClientError } from '@/api/types'
import { audioHandlers } from './audio'
import { serveEvents } from './eventStream'
import { generateHandlers } from './generate'
import { MOCK_ENDPOINT, mockUrl, refusal } from './http'
import { modelsHandlers } from './models'
import { settingsHandlers } from './settings'
import { startHandlers } from './start'
import { createTaskSimulator } from './taskSimulator'

export { MOCK_ENDPOINT }

const simulator = createTaskSimulator()
const events = ws.link('ws://127.0.0.1:8765/events')

export const httpHandlers = [
  http.get(mockUrl('/v1/status'), ({ request }) => {
    return (
      refusal(request) ?? HttpResponse.json<BackendStatus>({ version: '0.0.0-mock', ready: true })
    )
  }),

  http.post(mockUrl('/v1/tasks/:id/cancel'), ({ request, params }) => {
    const refused = refusal(request)
    if (refused) return refused
    if (simulator.cancel(String(params.id))) return new HttpResponse(null, { status: 202 })
    // Not the training simulator's task: a domain's handler below may own it.
    return undefined
  }),

  http.post(mockUrl('/v1/diagnostics/client-error'), async ({ request }) => {
    const refused = refusal(request)
    if (refused) return refused
    console.info('client error report', (await request.json()) as ClientError)
    return new HttpResponse(null, { status: 204 })
  }),

  ...audioHandlers,
  ...generateHandlers,
  ...modelsHandlers,
  ...startHandlers,
  ...settingsHandlers,

  // No mock owns the task.
  http.post(mockUrl('/v1/tasks/:id/cancel'), ({ request }) => {
    return refusal(request) ?? new HttpResponse(null, { status: 404 })
  }),
]

export const handlers = [
  ...httpHandlers,
  events.addEventListener('connection', ({ client }) =>
    serveEvents(client, simulator, MOCK_ENDPOINT.token),
  ),
]
