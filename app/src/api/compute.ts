import { useQuery } from '@tanstack/react-query'
import { useBackendStore } from '@/stores/backend'
import { api } from './client'
import type { Schema, TaskEvent } from './types'

export type ComputeState = Schema<'ComputeState'>

export const computeKey = ['compute'] as const

/** Whether the backend's compute process holds a speech model. Its events keep this current;
 * it is read again whenever the link to the backend is made. */
export function useCompute() {
  const ready = useBackendStore((state) => state.status === 'ready')
  const query = useQuery({
    queryKey: computeKey,
    queryFn: ({ signal }) => api.get<ComputeState>('/v1/compute', signal),
    enabled: ready,
  })
  return ready ? query.data : undefined
}

/** Ends the idle compute process, which gives back all the memory it holds. */
export const unloadModel = () => api.post<ComputeState>('/v1/compute/unload')

/** The state a `model_state` event tells of; undefined for any other event. */
export const computeStateOf = (event: TaskEvent): ComputeState | undefined =>
  event.event === 'model_state' ? { model_loaded: event.loaded === true } : undefined
