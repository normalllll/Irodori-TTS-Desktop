import { describe, expect, it } from 'bun:test'
import { getResponse } from 'msw'
import { httpHandlers, MOCK_ENDPOINT } from './handlers'
import { resetStartMock } from './start'

const request = (path: string, token = MOCK_ENDPOINT.token, method = 'GET') =>
  getResponse(
    httpHandlers,
    new Request(new URL(path, MOCK_ENDPOINT.baseUrl), {
      method,
      headers: { Authorization: `Bearer ${token}` },
    }),
  )

describe('mock HTTP routes', () => {
  it('answers with the token and refuses other callers', async () => {
    const response = await request('/v1/status')
    expect(await response?.json()).toMatchObject({ ready: true })
    expect((await request('/v1/status', 'wrong'))?.status).toBe(401)
  })

  it('does not find a task that is not running', async () => {
    const response = await request('/v1/tasks/nothing/cancel', MOCK_ENDPOINT.token, 'POST')
    expect(response?.status).toBe(404)
  })

  it('cancels only the requested download and rejects a second stop', async () => {
    resetStartMock('downloading')
    try {
      const cancel = (id: string) => request(`/v1/tasks/${id}/cancel`, MOCK_ENDPOINT.token, 'POST')
      expect((await cancel('other'))?.status).toBe(404)
      const response = await cancel('mock-download-0')
      expect(await response?.json()).toMatchObject({ id: 'mock-download-0', status: 'stopped' })
      expect((await cancel('mock-download-0'))?.status).toBe(409)
    } finally {
      resetStartMock()
    }
  })
})
