import { create } from 'zustand'
import type { BackendEndpoint } from '@/api/types'

export interface BackendState {
  status: 'starting' | 'ready' | 'exited'
  endpoint: BackendEndpoint | null
  exitCode: number | null
  setStarting: () => void
  setReady: (endpoint: BackendEndpoint) => void
  setExited: (exitCode: number | null) => void
}

export const useBackendStore = create<BackendState>()((set) => ({
  status: 'starting',
  endpoint: null,
  exitCode: null,
  setStarting: () => set({ status: 'starting', endpoint: null, exitCode: null }),
  setReady: (endpoint) => set({ status: 'ready', endpoint, exitCode: null }),
  setExited: (exitCode) => set({ status: 'exited', endpoint: null, exitCode }),
}))
