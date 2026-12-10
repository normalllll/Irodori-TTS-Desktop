import type { TFunction } from 'i18next'
import { showError } from '@/components/ui/toasts'
import { ApiError, BackendUnavailableError } from './client'

/** A text as the backend sends it: already written out, or a translation key with its values. */
export type Message = string | { key: string; params?: Record<string, unknown> }

export function isMessageKey(value: unknown): value is Exclude<Message, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>).key === 'string'
  )
}

export function isMessage(value: unknown): value is Message {
  return typeof value === 'string' || isMessageKey(value)
}

export function translateMessage(t: TFunction, message: Message): string {
  if (typeof message === 'string') return message
  const { key, params = {} } = message
  // Carries a text that has no translation key.
  if (key === 'api.text') return String(params.text ?? '')

  const values: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(params)) {
    values[name] = isMessageKey(value) ? translateMessage(t, value) : value
  }
  // The backend names the number that picks a plural form `n`; the catalogues call it `count`.
  const count = Number(values.count ?? values.n)
  if (Number.isFinite(count)) values.count = count
  // `replace` keeps a value named like an i18next option (`context`, `ns`) from acting as one.
  return t(key, { replace: values, ...(Number.isFinite(count) && { count }) })
}

/** The text to show for a failed request. */
export function apiErrorMessage(t: TFunction, error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body as { error?: unknown } | null | undefined
    const detail = typeof body === 'object' ? body?.error : undefined
    return isMessageKey(detail)
      ? translateMessage(t, detail)
      : t('ui.error_http', { status: error.status })
  }
  if (error instanceof BackendUnavailableError) return t('ui.error_backend_unavailable')
  // `fetch` rejects with a TypeError when no response arrives.
  if (error instanceof TypeError) return t('ui.error_network')
  if (error instanceof Error && error.message) return error.message
  return t('ui.error_unknown')
}

export function showApiError(t: TFunction, title: string, error: unknown): void {
  showError(title, apiErrorMessage(t, error))
}
