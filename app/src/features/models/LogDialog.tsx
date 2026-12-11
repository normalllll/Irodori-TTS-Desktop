import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { apiErrorMessage } from '@/api/messages'
import { taskLogQuery } from '@/api/projects'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose } from '@/components/ui/dialog'

/** A task's worker log, newest lines last. */
export function LogDialog({ taskId, onClose }: { taskId: string | null; onClose: () => void }) {
  const { t } = useTranslation()
  const { data, error, isPending } = useQuery({ ...taskLogQuery(taskId ?? ''), enabled: !!taskId })
  return (
    <Dialog
      open={!!taskId}
      onOpenChange={(open) => !open && onClose()}
      title={t('page_models.log_title')}
      className="w-[min(46rem,calc(100vw-2rem))]"
      footer={<DialogClose render={<Button size="pill">{t('page_models.close')}</Button>} />}
    >
      <pre className="scrollbar-clear-corner m-0 max-h-[60vh] min-h-24 overflow-auto rounded-card bg-fill p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-fg-2 select-text">
        {error
          ? apiErrorMessage(t, error)
          : isPending
            ? t('page_models.loading')
            : data || t('page_models.log_empty')}
      </pre>
    </Dialog>
  )
}
