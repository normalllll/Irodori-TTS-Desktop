import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { type ReactElement, type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { cn } from './cn'

export interface DialogProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  /** The element that opens the dialog, when `open` is not controlled from outside. */
  trigger?: ReactElement
  title: ReactNode
  description?: ReactNode
  /** The buttons, aligned to the end. */
  footer?: ReactNode
  children?: ReactNode
  className?: string
}

export const DIALOG_BACKDROP =
  'fixed inset-0 z-40 bg-[rgb(0_0_0/0.4)] transition-opacity duration-150 ' +
  'data-starting-style:opacity-0 data-ending-style:opacity-0'

export const DIALOG_POPUP =
  'fixed top-1/2 left-1/2 z-40 flex max-h-[calc(100vh-7.5rem)] w-[min(28rem,calc(100vw-2rem))] ' +
  '-translate-x-1/2 -translate-y-1/2 flex-col gap-3.5 rounded-[20px] bg-surface p-5 text-fg ' +
  'shadow-popover outline-none transition-[opacity,scale] duration-150 ' +
  'data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 ' +
  'data-ending-style:opacity-0'

/** Closes the dialog it is in; takes a `render` element such as a `Button`. */
export const DialogClose = BaseDialog.Close

/**
 * The scrolling body of a dialog. At fractional display scales the body can come out a fraction
 * of a pixel shorter than its content, which would show a scroll bar with nothing to scroll; it
 * scrolls only when the content is taller by a whole pixel.
 */
function DialogBody({ children }: { children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [scrolls, setScrolls] = useState(false)
  useLayoutEffect(() => {
    const outer = body.current
    const inner = content.current
    if (!outer || !inner) return
    const measure = () => setScrolls(inner.getBoundingClientRect().height - outer.clientHeight >= 1)
    const observer = new ResizeObserver(measure)
    observer.observe(outer)
    observer.observe(inner)
    measure()
    return () => observer.disconnect()
  }, [])
  return (
    <div
      ref={body}
      className={cn('-m-1 min-h-0', scrolls ? 'overflow-y-auto' : 'overflow-y-hidden')}
    >
      {/* The room around it keeps the focus ring of a full-width field from being cut off. */}
      <div ref={content} className="p-1">
        {children}
      </div>
    </div>
  )
}

export function Dialog({
  trigger,
  title,
  description,
  footer,
  children,
  className,
  ...root
}: DialogProps) {
  return (
    <BaseDialog.Root {...root}>
      {trigger && <BaseDialog.Trigger render={trigger} />}
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={DIALOG_BACKDROP} />
        <BaseDialog.Popup className={cn(DIALOG_POPUP, className)}>
          <BaseDialog.Title className="m-0 text-lg font-bold break-words">{title}</BaseDialog.Title>
          {description && (
            <BaseDialog.Description className="m-0 text-[13px] text-pretty break-words text-muted">
              {description}
            </BaseDialog.Description>
          )}
          {children && <DialogBody>{children}</DialogBody>}
          {footer && <div className="flex flex-wrap justify-end gap-2">{footer}</div>}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}
