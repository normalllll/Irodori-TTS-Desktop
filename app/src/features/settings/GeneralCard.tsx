import { FolderOpen16Regular } from '@fluentui/react-icons'
import { useTranslation } from 'react-i18next'
import { translateMessage, type Message } from '@/api/messages'
import { useEnvironment } from '@/api/resources'
import { useSettings, type SettingsPatch } from '@/api/settings'
import { Button } from '@/components/ui/button'
import { Segmented } from '@/components/ui/segmented'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { catalogues } from '@/i18n/catalogues'
import { pickFolder } from '@/platform/files'
import { useSettingsStore, type Language, type ThemePreference } from '@/stores/settings'
import { backendLanguage, projectFolder } from './logic'
import { Card, PathText, Row } from './parts'
import { useSaveSettings } from './useSaveSettings'

// A language is named in itself, whatever the app is set to.
const LANGUAGES: { value: Language; label: string }[] = [
  { value: 'zh-CN', label: catalogues['zh-CN'].settings.language_zh },
  { value: 'en', label: catalogues.en.settings.language_en },
]

export function GeneralCard() {
  const { t } = useTranslation()
  const { theme, language, reduceMotion, setTheme, setLanguage, setReduceMotion } =
    useSettingsStore()
  const response = useSettings().data
  const environment = useEnvironment().data
  const save = useSaveSettings()
  const settings = response?.settings

  // The window follows at once; the backend keeps the same choice for its next start.
  const apply = (local: () => void, changes: SettingsPatch) => {
    local()
    void save(changes)
  }

  const chooseFolder = async () => {
    const path = await pickFolder()
    if (path) await save({ project_root: path })
  }

  const address = settings && `http://127.0.0.1:${settings.api_port}`
  const problem = response?.api_problem as Message | null | undefined

  return (
    <Card title={t('page_settings.general')} meta={t('page_settings.autosave')}>
      <Row label={t('page_settings.language')}>
        <Select
          aria-label={t('page_settings.language')}
          className="w-44"
          value={language}
          onValueChange={(value) =>
            apply(() => setLanguage(value), { language: backendLanguage(value) })
          }
          options={LANGUAGES}
        />
      </Row>
      <Row label={t('page_settings.appearance')}>
        <Segmented<ThemePreference>
          size="sm"
          className="min-w-60"
          aria-label={t('page_settings.appearance')}
          value={theme}
          onValueChange={(value) => apply(() => setTheme(value), { theme: value })}
          options={[
            { value: 'system', label: t('page_settings.theme_system') },
            { value: 'light', label: t('page_settings.theme_light') },
            { value: 'dark', label: t('page_settings.theme_dark') },
          ]}
        />
      </Row>
      <Row label={t('page_settings.reduce_motion')} hint={t('page_settings.reduce_motion_hint')}>
        <Switch
          aria-label={t('page_settings.reduce_motion')}
          checked={reduceMotion}
          onCheckedChange={(checked) =>
            apply(() => setReduceMotion(checked), { reduce_motion: checked })
          }
        />
      </Row>
      <Row
        label={t('page_settings.project_folder')}
        hint={
          settings && (
            <PathText>{projectFolder(settings.project_root, environment?.data_root)}</PathText>
          )
        }
      >
        <Button disabled={!settings} onClick={() => void chooseFolder()}>
          <FolderOpen16Regular aria-hidden />
          {t('page_settings.browse')}
        </Button>
      </Row>
      <Row
        label={t('page_settings.local_api')}
        hint={
          <>
            {t('page_settings.local_api_hint')}
            {response?.api_running && address && <PathText>{address}</PathText>}
            {problem && (
              <span className="block font-bold text-danger-text">
                {translateMessage(t, problem)}
              </span>
            )}
          </>
        }
      >
        <Switch
          aria-label={t('page_settings.local_api')}
          disabled={!settings}
          checked={settings?.api_enabled ?? false}
          onCheckedChange={(checked) => void save({ api_enabled: checked })}
        />
      </Row>
    </Card>
  )
}
