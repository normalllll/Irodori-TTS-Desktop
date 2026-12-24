import { AlertDialog } from '@base-ui/react/alert-dialog'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from './button'
import { Checkbox } from './checkbox'
import { cn } from './cn'
import { useConfirmStore, type ConfirmRequest } from './confirm-store'
import { DIALOG_BACKDROP, DIALOG_POPUP } from './dialog'

export { confirm, confirmWithOption, type ConfirmOptions } from './confirm-store'

/** A question asked from a popover covers it. */
const ABOVE = 'z-60'

/** Shows the questions asked with `confirm`; mounted once, in the shell. */
export function ConfirmHost() {
  const { t } = useTranslation()
  const next = useConfirmStore((state) => state.queue[0])
  // The question stays rendered while the dialog fades out.
  const [shown, setShown] = useState<ConfirmRequest | undefined>(next)
  const [option, setOption] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  if (next && next !== shown) {
    setShown(next)
    setOption(false)
  }

  const answer = (confirmed: boolean) => {
    if (!next) return
    useConfirmStore.setState(({ queue }) => ({ queue: queue.slice(1) }))
    next.resolve({ confirmed, option: confirmed && option })
  }

  return (
    <AlertDialog.Root open={Boolean(next)} onOpenChange={(open) => !open && answer(false)}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={cn(DIALOG_BACKDROP, ABOVE)} />
        {/* Enter on a question that was not read must not delete anything. */}
        <AlertDialog.Popup
          initialFocus={shown?.danger ? cancel : undefined}
          className={cn(DIALOG_POPUP, ABOVE)}
        >
          <AlertDialog.Title className="m-0 text-lg font-bold break-words">
            {shown?.title}
          </AlertDialog.Title>
          {shown?.description && (
            <AlertDialog.Description className="m-0 min-h-0 overflow-y-auto text-[13px] break-words whitespace-pre-line text-muted">
              {shown.description}
            </AlertDialog.Description>
          )}
          {shown?.option && (
            <Checkbox label={shown.option.label} checked={option} onCheckedChange={setOption} />
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button ref={cancel} onClick={() => answer(false)}>
              {t('ui.cancel')}
            </Button>
            <Button
              variant={shown?.danger ? 'destructive' : 'primary'}
              disabled={shown?.option?.required && !option}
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
