import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { error as logError } from '@tauri-apps/plugin-log'
import type { ThemePreference } from '@/stores/settings'

export { isTauri }

export function setWindowTheme(theme: ThemePreference): void {
  if (!isTauri()) return
  void getCurrentWindow()
    .setTheme(theme === 'system' ? null : theme)
    .catch(() => {})
}

/** Writes to the application log, or to the console outside the desktop shell. */
export function writeErrorLog(message: string): void {
  if (!isTauri()) {
    console.error(message)
    return
  }
  void logError(message).catch(() => console.error(message))
}
