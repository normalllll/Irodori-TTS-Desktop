import { useSyncExternalStore } from 'react'

/** Below this window height the page's fixed parts take less room, so the editor keeps its own. */
export const SHORT_WINDOW = '(max-height: 760px)'

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(SHORT_WINDOW)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

export function useShortWindow(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(SHORT_WINDOW).matches)
}
