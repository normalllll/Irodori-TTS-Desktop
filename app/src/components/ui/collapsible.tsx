import { Collapsible as BaseCollapsible } from '@base-ui/react/collapsible'
import { CaretDown12Filled } from '@fluentui/react-icons'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from './cn'

export interface CollapsibleProps {
  /** The text of the expander; "More" by default. */
  label?: ReactNode
  children: ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  className?: string
}

export function Collapsible({ label, children, className, ...root }: CollapsibleProps) {
  const { t } = useTranslation()
  return (
    <BaseCollapsible.Root {...root} className={cn('flex min-w-0 flex-col gap-2.5', className)}>
      <BaseCollapsible.Trigger className="group flex h-[34px] items-center gap-1.5 self-start rounded-pill border-0 bg-fill-strong px-3.5 text-[13px] font-bold whitespace-nowrap text-fg hover:brightness-95">
        {label ?? t('ui.more')}
        <CaretDown12Filled
          aria-hidden
          className="transition-transform duration-200 group-data-panel-open:rotate-180"
        />
      </BaseCollapsible.Trigger>
      <BaseCollapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-starting-style:h-0 data-ending-style:h-0">
        {children}
      </BaseCollapsible.Panel>
    </BaseCollapsible.Root>
  )
}
