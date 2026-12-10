import type { ReactNode } from 'react'

export function Page({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex h-full min-w-0 flex-col gap-3.5">
      <h1 className="m-0 truncate text-[26px] leading-9 font-bold">{title}</h1>
      {children}
    </div>
  )
}
