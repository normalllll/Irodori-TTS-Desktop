import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip'
import type { ReactElement, ReactNode } from 'react'
import { cn } from './cn'
import { POPUP } from './popup'

export interface TooltipProps {
  label: ReactNode
  /** A focusable element. It needs its own accessible name: the tooltip is visual only. */
  children: ReactElement
  side?: BaseTooltip.Positioner.Props['side']
  className?: string
}

export function Tooltip({ label, children, side = 'top', className }: TooltipProps) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={6} className="z-50">
          <BaseTooltip.Popup
            className={cn(POPUP, 'max-w-64 rounded-control-sm px-2.5 py-1 text-xs', className)}
          >
            {label}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  )
}
