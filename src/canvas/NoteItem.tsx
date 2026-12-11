import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'

import { mentions, noteChange } from '@/host/noteChange.ts'
import type { Inline } from '@/shared/markdown.ts'

/**
 * One change in What's new: its headline, and the detail folded under it
 * (`noteChange`). The headline is the summary of a native disclosure, so it is
 * one press or Enter to open and needs no state here; the detail wraps and is
 * never cut. A change that mentions the person opens on its own. A change with
 * no detail, or from before the format, is drawn as it is.
 */
export function NoteItem({ item, mark, draw }: { item: readonly Inline[]; mark: string | null; draw(nodes: readonly Inline[]): ReactNode }) {
  const { headline, detail } = noteChange(item)
  if (!headline) return <li className="break-words">{draw(item)}</li>
  if (!detail.length) {
    return (
      <li className="break-words" data-note-change="">
        <strong>{draw(headline)}</strong>
      </li>
    )
  }
  return (
    <li data-note-change="">
      <details className="group" open={mentions(detail, mark) || undefined}>
        <summary className="hover:text-foreground focus-visible:ring-ring inline-flex max-w-full cursor-pointer list-none items-start gap-1 rounded-sm outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
          <strong className="min-w-0 break-words">{draw(headline)}</strong>
          <ChevronRight aria-hidden className="text-muted-foreground mt-1 size-3 shrink-0 transition-transform group-open:rotate-90" />
        </summary>
        <p className="text-muted-foreground break-words" data-note-detail="">
          {draw(detail)}
        </p>
      </details>
    </li>
  )
}
