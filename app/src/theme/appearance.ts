import { useSettingsStore, type ThemePreference } from '@/stores/settings'

export const DARK_QUERY = '(prefers-color-scheme: dark)'
export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

export interface AppearanceOptions {
  root?: HTMLElement
  matchMedia?: (query: string) => MediaQueryList
  /** Lets the native window frame follow the preference. */
  onThemeChange?: (theme: ThemePreference) => void
}

/**
 * Mirrors the settings and the matching OS preferences onto the root element, and keeps doing so
 * until the returned function is called.
 */
export function startAppearanceSync({
  root = document.documentElement,
  matchMedia = (query) => window.matchMedia(query),
  onThemeChange,
}: AppearanceOptions = {}): () => void {
  const dark = matchMedia(DARK_QUERY)
  const reducedMotion = matchMedia(REDUCED_MOTION_QUERY)
  let preference: ThemePreference | undefined

  const apply = () => {
    const { theme, language, reduceMotion } = useSettingsStore.getState()
    root.dataset.theme = theme === 'system' ? (dark.matches ? 'dark' : 'light') : theme
    root.dataset.reduceMotion = String(reduceMotion || reducedMotion.matches)
    root.lang = language
    if (theme !== preference) {
      preference = theme
      onThemeChange?.(theme)
    }
  }

  apply()
  const unsubscribe = useSettingsStore.subscribe(apply)
  dark.addEventListener('change', apply)
  reducedMotion.addEventListener('change', apply)

  return () => {
    unsubscribe()
    dark.removeEventListener('change', apply)
    reducedMotion.removeEventListener('change', apply)
  }
}
