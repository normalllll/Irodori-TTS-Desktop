import { flushSync } from 'react-dom'
import { useSettingsStore } from '@/stores/settings'

/** How long the circle takes to cover the window. */
export const REVEAL_MS = 400

type Theme = 'light' | 'dark'

/** The radius from (x, y) that reaches the farthest corner of the window. */
export function revealRadius(x: number, y: number, width: number, height: number): number {
  return Math.hypot(Math.max(x, width - x), Math.max(y, height - y))
}

/**
 * Stores `theme` as the chosen one. Where view transitions exist and motion is welcome, the new
 * colours appear in a circle that grows from `origin` (the centre of the button that was pressed).
 */
export function switchTheme(theme: Theme, origin?: { x: number; y: number }) {
  const root = document.documentElement
  const apply = () => useSettingsStore.getState().setTheme(theme)
  const still = root.dataset.reduceMotion === 'true'
  if (still || !origin || typeof document.startViewTransition !== 'function') {
    apply()
    return
  }
  // The store's subscribers set the theme attribute; React redraws what depends on the theme
  // inside the callback, so the new picture is complete when it is taken.
  const transition = document.startViewTransition(() => flushSync(apply))
  const radius = revealRadius(origin.x, origin.y, window.innerWidth, window.innerHeight)
  transition.ready
    .then(() => {
      root.animate(
        {
          clipPath: [
            `circle(0px at ${origin.x}px ${origin.y}px)`,
            `circle(${radius}px at ${origin.x}px ${origin.y}px)`,
          ],
        },
        { duration: REVEAL_MS, easing: 'ease-out', pseudoElement: '::view-transition-new(root)' },
      )
    })
    // A transition that is skipped (the window hidden, another one started) still applied the theme.
    .catch(() => {})
}
