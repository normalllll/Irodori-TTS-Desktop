/** Shared by the floating parts: menus, popovers, selects and tooltips. */
export const POPUP =
  'rounded-card bg-surface text-fg shadow-popover outline-none origin-(--transform-origin) ' +
  'transition-[opacity,scale] duration-150 data-starting-style:scale-95 ' +
  'data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0'

export const LIST_ITEM =
  'flex min-h-[34px] cursor-pointer items-center gap-2.5 rounded-[8px] px-2 py-1 text-[13px] font-medium ' +
  'outline-none select-none data-highlighted:bg-accent-soft data-disabled:cursor-default ' +
  'data-disabled:opacity-50'
