/** `GET /v1/status` */
export interface BackendStatus {
  version: string
  ready: boolean
}

/** A message on the `/events` WebSocket; further fields depend on `event`. */
export interface TaskEvent {
  task_id: string
  kind: string
  event: string
  [field: string]: unknown
}

/** `POST /v1/diagnostics/client-error` */
export interface ClientError {
  message: string
  stack: string
  url: string
  kind: string
}

/** Result of the `backend_info` command. */
export interface BackendInfo {
  baseUrl: string
  token: string
  state: 'starting' | 'ready' | 'exited'
}

export interface BackendEndpoint {
  baseUrl: string
  token: string
}
