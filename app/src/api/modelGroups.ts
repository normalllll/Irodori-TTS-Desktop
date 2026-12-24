import { useQuery } from '@tanstack/react-query'
import { useBackendStore } from '@/stores/backend'
import { api } from './client'
import type { Schema } from './types'

export type ModelGroup = Schema<'ModelGroup'>
export type ModelGroups = Schema<'ModelGroups'>

export const modelGroupsKey = ['model-groups'] as const

const group = (id: string) => `/v1/model-groups/${encodeURIComponent(id)}`

const NONE: ModelGroups = { groups: [], members: {} }

/** The user's categories of models; none until they are loaded. */
export function useModelGroups(): ModelGroups {
  const ready = useBackendStore((state) => state.status === 'ready')
  const { data } = useQuery({
    queryKey: modelGroupsKey,
    queryFn: ({ signal }) => api.get<ModelGroups>('/v1/model-groups', signal),
    enabled: ready,
  })
  return data ?? NONE
}

export const createModelGroup = (name: string) => api.post<ModelGroup>('/v1/model-groups', { name })

export const renameModelGroup = (id: string, name: string) =>
  api.patch<ModelGroup>(group(id), { name })

/** Deletes a category; the models in it stay. */
export const deleteModelGroup = (id: string) => api.del<ModelGroups>(group(id))

/** Puts projects and imported models (by their ids) into a category, or into none. */
export const moveToModelGroup = (ids: string[], to: string | null) =>
  api.put<ModelGroups>('/v1/model-groups/members', { ids, group: to })
