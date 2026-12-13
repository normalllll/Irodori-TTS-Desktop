import { Menu as BaseMenu } from '@base-ui/react/menu'
import { Checkmark16Regular } from '@fluentui/react-icons'
import type { ReactElement, ReactNode } from 'react'
import { cn } from './cn'
import { LIST_ITEM, POPUP } from './popup'

export interface MenuProps {
  /** The button that opens the menu. */
  trigger: ReactElement
  children: ReactNode
  side?: BaseMenu.Positioner.Props['side']
  align?: BaseMenu.Positioner.Props['align']
  open?: boolean
  onOpenChange?: (open: boolean) => void
  className?: string
}

export function Menu({
  trigger,
  children,
  side = 'bottom',
  align = 'start',
  open,
  onOpenChange,
  className,
}: MenuProps) {
  return (
    <BaseMenu.Root open={open} onOpenChange={onOpenChange}>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner side={side} align={align} sideOffset={6} className="z-50">
          <BaseMenu.Popup
            className={cn(
              POPUP,
              'scrollbar-clear-corner max-h-(--available-height) min-w-40 overflow-y-auto p-[5px]',
              className,
            )}
          >
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  )
}

export type MenuItemProps = Omit<BaseMenu.Item.Props, 'className'> & {
  danger?: boolean
  className?: string
}

export function MenuItem({ danger, className, ...props }: MenuItemProps) {
  return (
    <BaseMenu.Item
      className={cn(LIST_ITEM, danger && 'text-danger-strong', className)}
      {...props}
    />
  )
}

export type MenuCheckboxItemProps = Omit<BaseMenu.CheckboxItem.Props, 'className'> & {
  className?: string
}

/** An item that turns a choice on and off, with a tick while it is on; the menu stays open. */
export function MenuCheckboxItem({ className, children, ...props }: MenuCheckboxItemProps) {
  return (
    <BaseMenu.CheckboxItem className={cn(LIST_ITEM, 'gap-2', className)} {...props}>
      <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
        <BaseMenu.CheckboxItemIndicator>
          <Checkmark16Regular />
        </BaseMenu.CheckboxItemIndicator>
      </span>
      {children}
    </BaseMenu.CheckboxItem>
  )
}

export type MenuRadioItemProps = Omit<BaseMenu.RadioItem.Props, 'className'> & {
  className?: string
}

/** One choice of a `MenuRadioGroup`, ticked while it is the group's value; choosing it closes
 * the menu. */
export function MenuRadioItem({ className, children, ...props }: MenuRadioItemProps) {
  return (
    <BaseMenu.RadioItem className={cn(LIST_ITEM, 'gap-2', className)} closeOnClick {...props}>
      <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
        <BaseMenu.RadioItemIndicator>
          <Checkmark16Regular />
        </BaseMenu.RadioItemIndicator>
      </span>
      {children}
    </BaseMenu.RadioItem>
  )
}

export const MenuRadioGroup = BaseMenu.RadioGroup

export function MenuSeparator({ className }: { className?: string }) {
  return <BaseMenu.Separator className={cn('mx-2 my-1 h-px bg-fill-strong', className)} />
}

export function MenuGroup({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <BaseMenu.Group>
      <BaseMenu.GroupLabel className="px-2 pt-1.5 pb-1 text-xs font-bold text-fg-4">
        {label}
      </BaseMenu.GroupLabel>
      {children}
    </BaseMenu.Group>
  )
}
