import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { showApiError } from '@/api/messages'
import { patchSettings, settingsKeys, type SettingsPatch } from '@/api/settings'

/** Saves a change at once and shows the settings the backend answers with. */
export function useSaveSettings() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  return async (changes: SettingsPatch): Promise<boolean> => {
    try {
      queryClient.setQueryData(settingsKeys.settings, await patchSettings(changes))
      return true
    } catch (error) {
      showApiError(t, t('page_settings.save_failed'), error)
      return false
    }
  }
}
