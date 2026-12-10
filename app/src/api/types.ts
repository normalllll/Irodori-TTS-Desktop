import type { components } from './schema'

/** A model of the backend's OpenAPI description. */
export type Schema<N extends keyof components['schemas']> = components['schemas'][N]

/** What the shell reads of `GET /v1/status`. */
export type BackendStatus = Pick<Schema<'StatusResponse'>, 'version' | 'ready'>

/** A message on the `/events` WebSocket (not described by the OpenAPI schema); further
 * fields depend on `event`. */
export interface TaskEvent {
  task_id: string
  kind: string
  event: string
  [field: string]: unknown
}

/** `POST /v1/diagnostics/client-error` */
export type ClientError = Schema<'ClientError'>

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
