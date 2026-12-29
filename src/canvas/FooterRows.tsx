import { Children, type ReactNode } from 'react'
import type { FooterItem } from '@/host/footerSections.ts'

/** Children are the existing reel controls in flattened row order. */
export function FooterRows({ rows, children }: {
  rows: { name: string; items: FooterItem[] }[]
  children: ReactNode
}) {
  if (!rows.length) return <>{children}</>
  const controls = Children.toArray(children)
  let end = 0
  return rows.map(({ name, items }) => {
    const start = end
    end += items.length
    return (
      <div key={name} role="group" aria-label={name} className="flex h-7 min-w-0 shrink-0 items-center gap-1">
        <span title={name} className="text-muted-foreground w-24 max-w-[32%] shrink-0 truncate px-1 text-xs">{name}</span>
        <div data-footer-scroll-row="" className="flex min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none]">
          {controls.slice(start, end)}
        </div>
      </div>
    )
  })
}
