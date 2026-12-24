import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { ModelSort } from '@/features/models/listing'

export type ThemePreference = 'system' | 'light' | 'dark'
export type Language = 'zh-CN' | 'en'

export interface SettingsState {
  theme: ThemePreference
  language: Language
  reduceMotion: boolean
  /** Recordings imported for transcription are cut at silences when longer than 12 s. */
  splitLongRecordings: boolean
  /** The order of the models page's list. */
  modelSort: ModelSort
  /** The parts of the model lists that are closed. */
  closedGroups: string[]
  setTheme: (theme: ThemePreference) => void
  setLanguage: (language: Language) => void
  setReduceMotion: (reduceMotion: boolean) => void
  setSplitLongRecordings: (split: boolean) => void
  setModelSort: (sort: ModelSort) => void
  setClosedGroups: (closedGroups: string[]) => void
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
      splitLongRecordings: true,
      modelSort: 'recent',
      closedGroups: [],
      setTheme: (theme) => set({ theme }),
      setLanguage: (language) => set({ language }),
      setReduceMotion: (reduceMotion) => set({ reduceMotion }),
      setSplitLongRecordings: (splitLongRecordings) => set({ splitLongRecordings }),
      setModelSort: (modelSort) => set({ modelSort }),
      setClosedGroups: (closedGroups) => set({ closedGroups }),
    }),
    { name: SETTINGS_KEY },
  ),
)
