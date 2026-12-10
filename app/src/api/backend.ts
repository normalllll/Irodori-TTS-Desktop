import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { isTauri, writeErrorLog } from '@/platform/tauri'
import { useBackendStore } from '@/stores/backend'
import { useTaskStore } from '@/stores/tasks'
import { connectEvents } from './events'
import { emitTaskEvent } from './taskEvents'
import type { BackendEndpoint, BackendInfo } from './types'

/** Endpoint used when the frontend runs in a plain browser. */
export function browserEndpoint(env: ImportMetaEnv = import.meta.env): BackendEndpoint | null {
  const baseUrl = env.VITE_BACKEND_URL
  const token = env.VITE_BACKEND_TOKEN
  return baseUrl && token ? { baseUrl, token } : null
}

/** Keeps the task store fed from whichever backend is currently ready. */
function followTaskEvents(): () => void {
  let disconnect: (() => void) | undefined
  let current: BackendEndpoint | null = null

  const sync = () => {
    const { endpoint } = useBackendStore.getState()
    if (endpoint?.baseUrl === current?.baseUrl && endpoint?.token === current?.token) return
    current = endpoint
    disconnect?.()
    disconnect = undefined
    useTaskStore.getState().reset()
    if (endpoint) {
      disconnect = connectEvents(endpoint, {
        onEvent: (event) => {
          useTaskStore.getState().apply(event)
          emitTaskEvent(event)
        },
        onReconnect: () => useTaskStore.getState().reset(),
      })
    }
  }

  sync()
  const unsubscribe = useBackendStore.subscribe(sync)
  return () => {
    unsubscribe()
    disconnect?.()
  }
}

async function followDesktopBackend(): Promise<void> {
  // An event that arrives while `backend_info` is in flight is newer than its answer.
  let revision = 0

  const refresh = async () => {
    const requested = ++revision
    const info = await invoke<BackendInfo>('backend_info')
    if (requested !== revision) return
    const store = useBackendStore.getState()
    if (info.state === 'ready') store.setReady({ baseUrl: info.baseUrl, token: info.token })
    else if (info.state === 'exited') store.setExited(store.exitCode)
    else store.setStarting()
  }

  await listen('backend-ready', () => void refresh().catch(reportFailure))
  await listen<{ code: number | null }>('backend-exited', (event) => {
    revision += 1
    useBackendStore.getState().setExited(event.payload.code)
  })
  await refresh()
}

function reportFailure(error: unknown): void {
  writeErrorLog(`Backend connection failed: ${String(error)}`)
}

/** `endpoint` is the backend to use when there is no desktop shell to start one. */
export function startBackendLink(endpoint: BackendEndpoint | null): void {
  followTaskEvents()
  if (isTauri()) {
    void followDesktopBackend().catch(reportFailure)
    return
  }
  if (endpoint) useBackendStore.getState().setReady(endpoint)
  else useBackendStore.getState().setExited(null)
}

export async function restartBackend(): Promise<void> {
  if (!isTauri()) return
  useBackendStore.getState().setStarting()
  try {
    await invoke('restart_backend')
  } catch (error) {
    useBackendStore.getState().setExited(null)
    reportFailure(error)
  }
}
