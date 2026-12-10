import { HttpResponse } from 'msw'
import type { BackendEndpoint } from '@/api/types'

export const MOCK_ENDPOINT: BackendEndpoint = {
  baseUrl: 'http://127.0.0.1:8765',
  token: 'mock-token',
}

export const mockUrl = (path: string): string => new URL(path, MOCK_ENDPOINT.baseUrl).toString()

/** The answer to a request without the token; `undefined` when it may go on. */
export function refusal(request: Request): HttpResponse<null> | undefined {
  if (request.headers.get('Authorization') === `Bearer ${MOCK_ENDPOINT.token}`) return undefined
  return new HttpResponse(null, { status: 401 })
}
