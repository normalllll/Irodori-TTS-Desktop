import { useTranslation } from 'react-i18next'
import { useSettings } from '@/api/settings'
import { Switch } from '@/components/ui/switch'
import { useSaveSettings } from '@/features/settings/useSaveSettings'

/** The setting for the names of exported files, beside where several are exported. */
export function ExportNames({ className }: { className?: string }) {
  const { t } = useTranslation()
  const settings = useSettings().data?.settings
  const save = useSaveSettings()
  if (!settings) return null
  return (
    <Switch
      className={className}
      label={t('page_generate.export_line_names')}
      checked={settings.export_line_names}
      onCheckedChange={(checked) => void save({ export_line_names: checked })}
    />
  )
}
