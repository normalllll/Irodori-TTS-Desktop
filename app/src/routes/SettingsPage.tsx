import { useTranslation } from 'react-i18next'
import { DiagnosticsCard } from '@/features/settings/DiagnosticsCard'
import { EnvironmentCard } from '@/features/settings/EnvironmentCard'
import { GeneralCard } from '@/features/settings/GeneralCard'
import { ModelFilesCard } from '@/features/settings/ModelFilesCard'
import { StorageCard } from '@/features/settings/StorageCard'
import { Page } from './Page'

export function SettingsPage() {
  const { t } = useTranslation()
  return (
    <Page title={t('app_shell.nav_settings')}>
      <div className="min-h-0 flex-1 overflow-y-auto pb-1">
        <div className="grid grid-cols-1 items-start gap-3.5 min-[960px]:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-3.5">
            <GeneralCard />
            <ModelFilesCard />
            <DiagnosticsCard />
          </div>
          <div className="flex min-w-0 flex-col gap-3.5">
            <EnvironmentCard />
            <StorageCard />
          </div>
        </div>
      </div>
    </Page>
  )
}
