import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { isMessage, translateMessage } from '@/api/messages'
import { useEnvironment } from '@/api/resources'
import { showError } from '@/components/ui/toasts'

/** Says at the start what of an earlier version's data could not be converted. */
export function useDataNotice(): void {
  const { t } = useTranslation()
  const notice = useEnvironment().data?.data_notice
  useEffect(() => {
    if (!isMessage(notice)) return
    showError(t('storage.data_upgrade_title'), translateMessage(t, notice), { persist: true })
  }, [notice, t])
}
