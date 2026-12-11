import { Popover as BasePopover } from '@base-ui/react/popover'
import type { ReactElement, ReactNode } from 'react'
import { cn } from './cn'
import { POPUP } from './popup'

export interface PopoverProps {
  /** The button that opens the popover. */
  trigger: ReactElement
  children: ReactNode
  side?: BasePopover.Positioner.Props['side']
  align?: BasePopover.Positioner.Props['align']
  open?: boolean
  onOpenChange?: (open: boolean) => void
  'aria-label'?: string
  className?: string
}

/** Closes the popover it is in; takes a `render` element such as a `Button`. */
export const PopoverClose = BasePopover.Close

export function Popover({
  trigger,
  children,
  side = 'bottom',
  align = 'start',
  open,
  onOpenChange,
  className,
  ...props
}: PopoverProps) {
  return (
    <BasePopover.Root open={open} onOpenChange={onOpenChange}>
      <BasePopover.Trigger render={trigger} />
      <BasePopover.Portal>
        <BasePopover.Positioner side={side} align={align} sideOffset={8} className="z-50">
          <BasePopover.Popup
            aria-label={props['aria-label']}
            className={cn(
              POPUP,
              'scrollbar-clear-corner max-h-(--available-height) overflow-y-auto p-3.5',
              className,
            )}
          >
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  )
}
