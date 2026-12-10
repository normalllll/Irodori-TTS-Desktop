import { useTranslation } from 'react-i18next'
import { Page } from './Page'

export function GeneratePage() {
  const { t } = useTranslation()
  return <Page title={t('app_shell.nav_generate')} />
}
