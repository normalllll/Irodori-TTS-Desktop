import { useTranslation } from 'react-i18next'
import { DiagnosticsCard } from '@/features/settings/DiagnosticsCard'
import { EnvironmentCard } from '@/features/settings/EnvironmentCard'
import { GeneralCard } from '@/features/settings/GeneralCard'
import { GenerationCard } from '@/features/settings/GenerationCard'
import { ModelFilesCard } from '@/features/settings/ModelFilesCard'
import { StorageCard } from '@/features/settings/StorageCard'
import { TranscriptionCard } from '@/features/settings/TranscriptionCard'
import { Page } from './Page'

export function SettingsPage() {
  const { t } = useTranslation()
  return (
    <Page title={t('app_shell.nav_settings')}>
      <div className="min-h-0 flex-1 overflow-y-auto pb-1">
        <div className="grid grid-cols-1 items-start gap-x-12 gap-y-8 pt-2 pr-1 min-[960px]:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-8">
            <GeneralCard />
            <ModelFilesCard />
            <DiagnosticsCard />
          </div>
          <div className="flex min-w-0 flex-col gap-8">
            <EnvironmentCard />
            <GenerationCard />
            <TranscriptionCard />
            <StorageCard />
          </div>
        </div>
      </div>
    </Page>
  )
}
