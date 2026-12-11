import type { ErrorComponentProps } from '@tanstack/react-router'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'

const details = (error: unknown) =>
  error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ''}` : String(error)

/** What a page that failed to render shows in its place; the shell around it keeps working. */
export function PageError({ error, reset }: ErrorComponentProps) {
  const { t } = useTranslation()
  const router = useRouter()
  const [copied, setCopied] = useState(false)

  const reload = () => {
    reset()
    void router.invalidate()
  }
  const copy = async () => {
    await navigator.clipboard.writeText(details(error))
    setCopied(true)
  }

  return (
    <div role="alert" className="flex h-full min-w-0">
      <EmptyState
        className="flex-1 rounded-panel bg-surface"
        title={t('app_shell.page_error_title')}
        description={t('app_shell.page_error_hint')}
        action={
          <>
            <Button variant="primary" size="pill" onClick={reload}>
              {t('app_shell.page_error_reload')}
            </Button>
            <Button size="pill" onClick={() => void copy()}>
              {copied ? t('app_shell.page_error_copied') : t('app_shell.page_error_copy')}
            </Button>
          </>
        }
      />
    </div>
  )
}
