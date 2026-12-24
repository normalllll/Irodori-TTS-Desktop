import { useQuery } from '@tanstack/react-query'
import { useBackendStore } from '@/stores/backend'
import { api } from './client'
import type { Schema } from './types'

export type VoiceGroup = Schema<'VoiceGroup'>
export type VoiceGroups = Schema<'VoiceGroups'>

export const voiceGroupsKey = ['voice-groups'] as const

const group = (id: string) => `/v1/voice-groups/${encodeURIComponent(id)}`

const NONE: VoiceGroups = { groups: [], members: {} }

/** The user's categories of models; none until they are loaded. */
export function useVoiceGroups(): VoiceGroups {
  const ready = useBackendStore((state) => state.status === 'ready')
  const { data } = useQuery({
    queryKey: voiceGroupsKey,
    queryFn: ({ signal }) => api.get<VoiceGroups>('/v1/voice-groups', signal),
    enabled: ready,
  })
  return data ?? NONE
}

export const createVoiceGroup = (name: string) => api.post<VoiceGroup>('/v1/voice-groups', { name })

export const renameVoiceGroup = (id: string, name: string) =>
  api.patch<VoiceGroup>(group(id), { name })

/** Deletes a category; the models in it stay. */
export const deleteVoiceGroup = (id: string) => api.del<VoiceGroups>(group(id))

/** Puts projects and imported models (by their ids) into a category, or into none. */
export const moveToVoiceGroup = (ids: string[], to: string | null) =>
  api.put<VoiceGroups>('/v1/voice-groups/members', { ids, group: to })
