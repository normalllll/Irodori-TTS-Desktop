import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type ThemePreference = 'system' | 'light' | 'dark'
export type Language = 'zh-CN' | 'en'

export interface SettingsState {
  theme: ThemePreference
  language: Language
  reduceMotion: boolean
  setTheme: (theme: ThemePreference) => void
  setLanguage: (language: Language) => void
  setReduceMotion: (reduceMotion: boolean) => void
}

export const SETTINGS_KEY = 'irodori.settings'

export function systemLanguage(locale = navigator.language): Language {
  return locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      theme: 'system',
      language: systemLanguage(),
      reduceMotion: false,
      setTheme: (theme) => set({ theme }),
      setLanguage: (language) => set({ language }),
      setReduceMotion: (reduceMotion) => set({ reduceMotion }),
    }),
    { name: SETTINGS_KEY },
  ),
)
