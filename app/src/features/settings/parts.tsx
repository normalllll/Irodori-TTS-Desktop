import { useId, type ReactNode } from 'react'

/** A section of the page with a title row: the title, a short note beside it, actions at the right. */
export function Card({
  title,
  meta,
  actions,
  children,
}: {
  title: string
  meta?: ReactNode
  actions?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <header className="flex min-h-7 flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={id} className="m-0 text-base font-extrabold">
          {title}
        </h2>
        {meta && <span className="min-w-0 text-xs break-words text-muted">{meta}</span>}
        {actions && (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{actions}</div>
        )}
      </header>
      {children}
    </section>
  )
}

/** A setting: its name and what it means at the left, the control at the right. */
export function Row({
  label,
  hint,
  children,
}: {
  label: string
  hint?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 py-1">
      <div className="flex min-w-40 flex-1 flex-col gap-0.5">
        <span className="text-[13px] font-bold">{label}</span>
        {hint && (
          <div className="text-xs leading-relaxed text-pretty break-words text-muted">{hint}</div>
        )}
      </div>
      {children && <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}

/** A path or address, which may be long and can be selected. */
export const PathText = ({ children }: { children: ReactNode }) => (
  <span className="block break-all select-text">{children}</span>
)
