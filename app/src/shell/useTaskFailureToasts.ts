import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { translateMessage } from '@/api/messages'
import { showError } from '@/components/ui/toasts'
import { useTaskStore } from '@/stores/tasks'
import { taskKindKey } from './taskKind'

export function useTaskFailureToasts(): void {
  const { t } = useTranslation()
  const failures = useTaskStore((state) => state.failures)

  useEffect(() => {
    // Reads the store rather than the rendered list, so a repeated run does not report twice.
    const { failures: pending, dismissFailure } = useTaskStore.getState()
    for (const failure of pending) {
      dismissFailure(failure.id)
      showError(
        t('app_shell.toast_task_failed', { task: t(taskKindKey(failure.kind)) }),
        translateMessage(t, failure.message),
        { persist: true },
      )
    }
  }, [failures, t])
}
