import { queryOptions, type QueryClient } from '@tanstack/react-query'
import { api } from '@/api/client'
import { avatarPath, type AvatarOwner } from '@/api/avatars'
import type { LoraModel } from '@/api/loraModels'
import type { ProjectSummary } from '@/api/projects'

/** What an avatar shows: its owner's picture when it has one, else a letter on a colour picked
 * from `colourKey`. A trained model and its project share the key, so they look alike. */
export interface AvatarSource {
  colourKey: string
  name: string
  owner: AvatarOwner | null
  /** Changes with the picture; null without one. */
  version: string | null
}

export function projectAvatar(project: Pick<ProjectSummary, 'id' | 'name' | 'avatar'>) {
  return {
    colourKey: project.id,
    name: project.name,
    owner: { kind: 'project', id: project.id },
    version: project.avatar ?? null,
  } satisfies AvatarSource
}

export function loraModelAvatar(
  loraModel: Pick<LoraModel, 'id' | 'name' | 'avatar' | 'project_id'>,
) {
  return {
    colourKey: loraModel.project_id ?? loraModel.id,
    name: loraModel.name,
    owner: { kind: 'lora_model', id: loraModel.id },
    version: loraModel.avatar ?? null,
  } satisfies AvatarSource
}

/** The first letter of a name, for its avatar. */
export function initial(name: string): string {
  const first = [...name.trim()][0] ?? '?'
  return first.toUpperCase()
}

/** Avatar colours: one solid colour per model, picked from its key. */
export const AVATAR_COLOURS = ['var(--pink)', '#6B9BD8', '#E6A15A', 'var(--accent)', '#E2574C']

export function avatarColour(key: string): string {
  let hash = 0
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return AVATAR_COLOURS[hash % AVATAR_COLOURS.length] as string
}

const KEY = 'avatar'
const watched = new WeakSet<QueryClient>()

/** Releases each picture's object URL when the cache drops or replaces it. */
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
      const url = event.query.state.data as string
      if (held && held !== url) URL.revokeObjectURL(held)
      urls.set(hash, url)
    }
  })
}

/**
 * The owner's picture as an object URL. The routes need the token in a header, which an image
 * element cannot send; the version in the key fetches a changed picture again.
 */
export function avatarQuery(
  client: QueryClient,
  owner: AvatarOwner | null,
  version: string | null,
) {
  releaseUrls(client)
  const path = owner && version ? avatarPath(owner) : null
  return queryOptions({
    queryKey: [KEY, path, version],
    queryFn: async ({ signal }) => URL.createObjectURL(await api.blob(path as string, signal)),
    enabled: path !== null,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  })
}

export interface Size {
  width: number
  height: number
}

/** Where the picture sits in the square crop view: its scale and its top-left corner. */
export interface Placement {
  scale: number
  x: number
  y: number
}

/** The picture scaled by `zoom` (1 fills the view) and moved by `x`, `y`, kept covering the
 * view; `previous` keeps the view's centre on the same point of the picture as `zoom` changes. */
export function place(view: number, image: Size, zoom: number, previous?: Placement): Placement {
  const scale = (view / Math.min(image.width, image.height)) * zoom
  const width = image.width * scale
  const height = image.height * scale
  let x = (view - width) / 2
  let y = (view - height) / 2
  if (previous) {
    x = view / 2 - ((view / 2 - previous.x) / previous.scale) * scale
    y = view / 2 - ((view / 2 - previous.y) / previous.scale) * scale
  }
  return { scale, ...clampTo(view, image, scale, x, y) }
}

/** The placement moved by `dx`, `dy`, kept covering the view. */
export function move(view: number, image: Size, at: Placement, dx: number, dy: number) {
  return { scale: at.scale, ...clampTo(view, image, at.scale, at.x + dx, at.y + dy) }
}

function clampTo(view: number, image: Size, scale: number, x: number, y: number) {
  const clamp = (value: number, low: number) => Math.min(0, Math.max(low, value))
  return {
    x: clamp(x, view - image.width * scale),
    y: clamp(y, view - image.height * scale),
  }
}

/** The part of the picture the view shows, each edge a fraction of its width or height. */
export function cropOf(view: number, image: Size, at: Placement) {
  const width = image.width * at.scale
  const height = image.height * at.scale
  return {
    left: Math.max(0, -at.x / width),
    top: Math.max(0, -at.y / height),
    width: Math.min(1, view / width),
    height: Math.min(1, view / height),
  }
}
