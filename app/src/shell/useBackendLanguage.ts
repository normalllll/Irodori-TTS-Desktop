import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { patchSettings, settingsKeys, useSettings } from '@/api/settings'
import { backendLanguage } from '@/features/settings/logic'
import { useSettingsStore } from '@/stores/settings'

/**
 * Keeps the backend's language, which its task messages and records are written in, the
 * same as the interface's, including the one the interface picked from the system.
 */
export function useBackendLanguage(): void {
  const language = useSettingsStore((state) => state.language)
  const { data } = useSettings()
  const client = useQueryClient()
  const current = data?.settings.language
  useEffect(() => {
    if (data === undefined) return
    const wanted = backendLanguage(language)
    if (current === wanted) return
    patchSettings({ language: wanted })
      .then((answer) => client.setQueryData(settingsKeys.settings, answer))
      // The next start tries again; messages stay readable in the other language meanwhile.
      .catch(() => undefined)
  }, [data, current, language, client])
}
