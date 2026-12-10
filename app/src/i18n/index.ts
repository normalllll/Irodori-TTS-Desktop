import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { useSettingsStore } from '@/stores/settings'

import { catalogues } from './catalogues'

// Shared with the backend: one folder per language, one file per namespace (the first part
// of a key).
export const resources = {
  en: { translation: catalogues.en },
  'zh-CN': { translation: catalogues['zh-CN'] },
}

/** Initialises i18next and keeps its language equal to the setting. */
export function startI18n(): void {
  void i18n.use(initReactI18next).init({
    resources,
    lng: useSettingsStore.getState().language,
    fallbackLng: 'en',
    // The catalogues are shared with the backend, which formats them with `str.format`.
    interpolation: { prefix: '{', suffix: '}', escapeValue: false },
  })
  useSettingsStore.subscribe(({ language }) => {
    if (i18n.language !== language) void i18n.changeLanguage(language)
  })
}
