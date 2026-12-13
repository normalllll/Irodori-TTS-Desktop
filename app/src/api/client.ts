import { useBackendStore } from '@/stores/backend'
import type { BackendEndpoint, BackendStatus, ClientError } from './types'

export class ApiError extends Error {
  readonly status: number
  readonly body: unknown

  constructor(status: number, body: unknown) {
    super(`HTTP ${status}`)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

export class BackendUnavailableError extends Error {
  constructor() {
    super('The backend is not running')
    this.name = 'BackendUnavailableError'
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  signal?: AbortSignal
}

export function createApiClient(getEndpoint: () => BackendEndpoint | null) {
  async function send(path: string, options: RequestOptions): Promise<Response> {
    const endpoint = getEndpoint()
    if (!endpoint) throw new BackendUnavailableError()

    const headers = new Headers({ Authorization: `Bearer ${endpoint.token}` })
    if (options.body !== undefined) headers.set('Content-Type', 'application/json')

    const response = await fetch(new URL(path, endpoint.baseUrl), {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    })
    if (!response.ok) {
      const text = await response.text()
      throw new ApiError(response.status, text ? parseBody(text) : undefined)
    }
    return response
  }

  async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const response = await send(path, options)
    const text = await response.text()
    return (text ? parseBody(text) : undefined) as T
  }

  return {
    request,
    get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
    post: <T>(path: string, body?: unknown, signal?: AbortSignal) =>
      request<T>(path, { method: 'POST', body, signal }),
    put: <T>(path: string, body?: unknown, signal?: AbortSignal) =>
      request<T>(path, { method: 'PUT', body, signal }),
    patch: <T>(path: string, body?: unknown, signal?: AbortSignal) =>
      request<T>(path, { method: 'PATCH', body, signal }),
    del: <T>(path: string, signal?: AbortSignal) => request<T>(path, { method: 'DELETE', signal }),
    /** A response that is a file, such as audio. */
    blob: async (path: string, signal?: AbortSignal) => (await send(path, { signal })).blob(),
    /** A file made from a request body, such as a picture scaled down by the backend. */
    postBlob: async (path: string, body: unknown, signal?: AbortSignal) =>
      (await send(path, { method: 'POST', body, signal })).blob(),
    status: (signal?: AbortSignal) => request<BackendStatus>('/v1/status', { signal }),
    cancelTask: (taskId: string) =>
      request<void>(`/v1/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' }),
    reportClientError: (error: ClientError) =>
      request<void>('/v1/diagnostics/client-error', { method: 'POST', body: error }),
  }
}

function parseBody(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export const api = createApiClient(() => useBackendStore.getState().endpoint)
