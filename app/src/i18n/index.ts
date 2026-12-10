import en from '@locales/en.json'
import zhCN from '@locales/zh-CN.json'
import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { useSettingsStore } from '@/stores/settings'

export const resources = {
  en: { translation: en },
  'zh-CN': { translation: zhCN },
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
