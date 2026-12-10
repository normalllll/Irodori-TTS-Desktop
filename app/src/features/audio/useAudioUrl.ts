import { queryOptions, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'

export interface AudioFile {
  blob: Blob
  /** An object URL of `blob`, valid while the file is cached. */
  url: string
}

const KEY = 'audio'
const watched = new WeakSet<QueryClient>()

/** Releases each file's object URL when the cache drops or replaces the file. */
function releaseUrls(client: QueryClient): void {
  if (watched.has(client)) return
  watched.add(client)
  const urls = new Map<string, string>()
  client.getQueryCache().subscribe((event) => {
    if (event.query.queryKey[0] !== KEY) return
    const hash = event.query.queryHash
    const held = urls.get(hash)
    if (event.type === 'removed') {
      if (held) URL.revokeObjectURL(held)
      urls.delete(hash)
    } else if (event.type === 'updated' && event.action.type === 'success') {
      const { url } = event.query.state.data as AudioFile
      if (held && held !== url) URL.revokeObjectURL(held)
      urls.set(hash, url)
    }
  })
}

/**
 * The audio file behind a backend route. The routes need the token in a header, which an audio
 * element cannot send, so the file is downloaded whole.
 */
export function audioQuery(client: QueryClient, path: string | null) {
  releaseUrls(client)
  return queryOptions({
    queryKey: [KEY, path],
    queryFn: async ({ signal }): Promise<AudioFile> => {
      const blob = await api.blob(path as string, signal)
      return { blob, url: URL.createObjectURL(blob) }
    },
    enabled: path !== null,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: false,
  })
}

export function useAudioFile(path: string | null) {
  const client = useQueryClient()
  return useQuery(audioQuery(client, path))
}

/** The query's `data` is an object URL for `<audio>`; `path` of `null` loads nothing. */
export function useAudioUrl(path: string | null) {
  const client = useQueryClient()
  return useQuery({ ...audioQuery(client, path), select: (file) => file.url })
}
