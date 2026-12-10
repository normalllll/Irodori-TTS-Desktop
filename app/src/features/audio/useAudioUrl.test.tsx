import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'bun:test'
import { getResponse } from 'msw'
import type { ReactNode } from 'react'
import { MOCK_AUDIO_PATH, mockWav } from '@/mocks/audio'
import { httpHandlers, MOCK_ENDPOINT } from '@/mocks/handlers'
import { useBackendStore } from '@/stores/backend'
import { useAudioUrl } from './useAudioUrl'

let client: QueryClient

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
)

beforeEach(() => {
  client = new QueryClient()
  useBackendStore.getState().setReady(MOCK_ENDPOINT)
  const answer = async (input: URL, init?: RequestInit) =>
    (await getResponse(httpHandlers, new Request(input, init))) ??
    new Response(null, { status: 404 })
  vi.spyOn(globalThis, 'fetch').mockImplementation(answer as unknown as typeof fetch)
})

afterEach(() => {
  client.clear()
  vi.restoreAllMocks()
  useBackendStore.getState().setStarting()
})

describe('useAudioUrl', () => {
  it('downloads the file with the token and releases its URL with the cache entry', async () => {
    const created = vi.spyOn(URL, 'createObjectURL')
    const revoked = vi.spyOn(URL, 'revokeObjectURL')
    const { result, unmount } = renderHook(() => useAudioUrl(MOCK_AUDIO_PATH), { wrapper })

    await waitFor(() => expect(result.current.data).toStartWith('blob:'))
    const [blob] = created.mock.calls[0] as [Blob]
    expect(blob.size).toBe(mockWav(4).length)
    expect(revoked).not.toHaveBeenCalled()

    const url = result.current.data!
    unmount()
    client.removeQueries()
    await waitFor(() => expect(revoked).toHaveBeenCalledWith(url))
  })

  it('releases the old URL when the file is downloaded again', async () => {
    const revoked = vi.spyOn(URL, 'revokeObjectURL')
    const { result } = renderHook(() => useAudioUrl(MOCK_AUDIO_PATH), { wrapper })
    await waitFor(() => expect(result.current.data).toBeDefined())
    const first = result.current.data!

    await client.invalidateQueries()
    await waitFor(() => expect(result.current.data).not.toBe(first))
    await waitFor(() => expect(revoked).toHaveBeenCalledWith(first))
  })

  it('asks for nothing without a path', () => {
    const { result } = renderHook(() => useAudioUrl(null), { wrapper })
    expect(result.current.fetchStatus).toBe('idle')
    expect(globalThis.fetch).not.toHaveBeenCalled()
  })
})
