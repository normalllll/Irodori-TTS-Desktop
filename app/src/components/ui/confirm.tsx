import { AlertDialog } from '@base-ui/react/alert-dialog'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './button'
import { useConfirmStore, type ConfirmRequest } from './confirm-store'
import { DIALOG_BACKDROP, DIALOG_POPUP } from './dialog'

export { confirm, type ConfirmOptions } from './confirm-store'

/** Shows the questions asked with `confirm`; mounted once, in the shell. */
export function ConfirmHost() {
  const { t } = useTranslation()
  const next = useConfirmStore((state) => state.queue[0])
  // The question stays rendered while the dialog fades out.
  const [shown, setShown] = useState<ConfirmRequest | undefined>(next)
  if (next && next !== shown) setShown(next)

  const answer = (confirmed: boolean) => {
    if (!next) return
    useConfirmStore.setState(({ queue }) => ({ queue: queue.slice(1) }))
    next.resolve(confirmed)
  }

  return (
    <AlertDialog.Root open={Boolean(next)} onOpenChange={(open) => !open && answer(false)}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={DIALOG_BACKDROP} />
        <AlertDialog.Popup className={DIALOG_POPUP}>
          <AlertDialog.Title className="m-0 text-lg font-bold break-words">
            {shown?.title}
          </AlertDialog.Title>
          {shown?.description && (
            <AlertDialog.Description className="m-0 min-h-0 overflow-y-auto text-[13px] break-words whitespace-pre-line text-muted">
              {shown.description}
            </AlertDialog.Description>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => answer(false)}>{t('ui.cancel')}</Button>
            <Button
              variant={shown?.danger ? 'destructive' : 'primary'}
              onClick={() => answer(true)}
            >
              {shown?.confirmLabel ?? t('ui.confirm')}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
