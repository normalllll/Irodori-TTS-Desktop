import type { SettingsPatch, TaskView } from '@/api/settings'
import type { Language } from '@/stores/settings'

export const backendLanguage = (language: Language): NonNullable<SettingsPatch['language']> =>
  language === 'zh-CN' ? 'zh_CN' : 'en'

/** A project folder as typed in the settings; a relative one lies in the data folder. */
export function projectFolder(setting: string, dataRoot: string | undefined): string {
  const absolute = /^([a-zA-Z]:[\\/]|[\\/])/.test(setting)
  if (absolute || !dataRoot) return setting
  return `${dataRoot.replace(/[\\/]+$/, '')}\\${setting}`
}

/** The newest of the tasks, listed newest first, that ended in an error. */
export const lastFailedTask = (tasks: readonly TaskView[]): TaskView | undefined =>
  tasks.find((task) => task.status === 'failed' || task.status === 'interrupted')

export function isHttpAddress(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname !== ''
  } catch {
    return false
  }
}
