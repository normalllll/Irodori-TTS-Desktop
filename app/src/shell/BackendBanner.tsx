import { ArrowClockwise16Regular, Warning20Filled } from '@fluentui/react-icons'
import { useTranslation } from 'react-i18next'
import { restartBackend } from '@/api/backend'
import { Button } from '@/components/ui/button'
import { isTauri } from '@/platform/tauri'
import { useBackendStore } from '@/stores/backend'

export function BackendBanner() {
  const { t } = useTranslation()
  const status = useBackendStore((state) => state.status)
  const exitCode = useBackendStore((state) => state.exitCode)
  if (status !== 'exited') return null

  return (
    <div
      role="alert"
      className="flex shrink-0 items-center gap-3 rounded-card bg-danger-bg py-2 pr-2 pl-4 text-[13px] font-bold text-danger-text"
    >
      <Warning20Filled className="shrink-0 text-danger-fg" aria-hidden />
      <span className="min-w-0 flex-1">
        {exitCode === null
          ? t('app_shell.backend_not_running')
          : t('app_shell.backend_exited', { code: exitCode })}
      </span>
      {isTauri() && (
        <Button variant="danger" onClick={() => void restartBackend()}>
          <ArrowClockwise16Regular aria-hidden />
          {t('app_shell.backend_restart')}
        </Button>
      )}
    </div>
  )
}
