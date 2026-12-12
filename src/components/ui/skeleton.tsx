import { cn } from '@/lib/utils.ts'

import { Skeleton } from './loading.tsx'

/** The widths the rows take, so a list being read does not look like a grid of equal bars. */
const WIDTHS = ['w-3/4', 'w-1/2', 'w-5/6', 'w-2/5', 'w-2/3', 'w-3/5']

/**
 * What a list looks like before it is read: rows in the list's own shape, still, with one sheen
 * crossing them (`src/skeleton.css`; transform only, still under reduced motion). The words are
 * always there for a screen reader and in the text of the page; the rows are decorative.
 *
 * `rows`: an icon, a name and a line under it, and a dot — a list of modules, versions or projects.
 * `lines`: lines of prose of falling length — notes being read.
 */
export function SkeletonList({
  label,
  rows = 4,
  shape = 'rows',
  className,
}: {
  /** What is being read, in words: "Reading the modules…". */
  label: string
  rows?: number
  shape?: 'rows' | 'lines'
  className?: string
}) {
  return (
    <div role="status" aria-live="polite" data-loading="" data-skeleton-list={shape} className={cn('flex flex-col', shape === 'rows' ? 'gap-1' : 'gap-2', className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, at) =>
        shape === 'rows' ? (
          <div key={at} aria-hidden className="flex items-center gap-2.5 px-1.5 py-1.5">
            <Skeleton className="size-4 shrink-0 rounded" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className={cn('h-2.5', WIDTHS[at % WIDTHS.length])} />
              <Skeleton className={cn('h-2 opacity-60', WIDTHS[(at + 2) % WIDTHS.length])} />
            </div>
            <Skeleton className="size-1.5 shrink-0 rounded-full" />
          </div>
        ) : (
          <Skeleton key={at} className={cn('h-2.5', at === rows - 1 ? 'w-2/5' : WIDTHS[at % WIDTHS.length])} />
        ),
      )}
    </div>
  )
}
