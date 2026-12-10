import { useTranslation } from 'react-i18next'
import { Checklist } from '@/features/start/Checklist'
import { SummaryCard } from '@/features/start/SummaryCard'
import { useDownloads } from '@/features/start/useDownloads'
import { Page } from './Page'

export function StartPage() {
  const { t } = useTranslation()
  const downloads = useDownloads()
  return (
    <Page title={t('app_shell.nav_start')}>
      <SummaryCard downloads={downloads} />
      <div className="min-h-0 flex-1 overflow-y-auto pb-1">
        <Checklist downloads={downloads} />
      </div>
    </Page>
  )
}
