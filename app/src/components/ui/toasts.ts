import { Toast } from '@base-ui/react/toast'

/** Reachable from outside React, so any module can report a failure. */
export const toasts = Toast.createToastManager()

/** How long an answer to the user's own action stays; hovering or focusing it pauses this. */
const ANSWER_TIMEOUT = 10_000

/** A toast that says something the user asked for has finished. */
export function showNotice(title: string, description?: string): void {
  toasts.add({ title, description, type: 'success', timeout: ANSWER_TIMEOUT })
}

/** The error toasts on screen, by title and description. */
const shown = new Set<string>()

/**
 * An error toast. An answer to something the user just did goes away by itself; a failure
 * of a background task (`persist`) stays until it is dismissed, since the user may not be
 * looking when it ends. The same error twice (a button pressed again) shows once.
 */
export function showError(
  title: string,
  description?: string,
  { persist = false }: { persist?: boolean } = {},
): void {
  const key = JSON.stringify([title, description ?? ''])
  if (shown.has(key)) return
  shown.add(key)
  toasts.add({
    title,
    description,
    type: 'error',
    priority: 'high',
    timeout: persist ? 0 : ANSWER_TIMEOUT,
    onClose: () => shown.delete(key),
  })
}
