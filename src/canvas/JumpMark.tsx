import { Footprints, Undo2, X } from 'lucide-react'

import { Button } from '@/components/ui/button.tsx'

import { jumpMarkText, type BackGone, type JumpMark as Mark } from '@/shared/jump.ts'
import { IconButton } from './IconButton.tsx'

/**
 * The mark an agent's `jump` leaves on the kehikko: "Jumped here by an
 * agent." (or "Moved to step 7 (Cap the rate) by an agent." when only the
 * step changed), and **Go back**, which restores exactly where the person was
 * — project, kehikko, epic, parts and step. See `shared/jump.ts`. A go from the
 * Inbox leaves the same mark, saying where the person came from ("Went here
 * from the Inbox. You were at Thesis › Auth · Wide."), and any line about where
 * it stopped short. What of the way back is gone meanwhile is said (`gone`),
 * and with none left there is no Go back.
 *
 * Text only: a step's title is the journey's, drawn as text and never as
 * markup. It stays until Go back, the close, or the person going somewhere
 * else themselves (`markStands`).
 */
export function JumpMark({ mark, gone = null, onBack, onClose }: { mark: Mark | null; gone?: BackGone | null; onBack(): void; onClose(): void }) {
  if (!mark) return null
  return (
    <div
      role="status"
      data-jump-mark=""
      className="bg-popover text-popover-foreground pointer-events-auto flex max-w-[min(90vw,32rem)] items-center gap-2 rounded-md border px-3 py-2 text-xs shadow-sm"
    >
      <Footprints className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
        <p>{jumpMarkText(mark)}</p>
        {mark.note ? (
          <p className="text-muted-foreground" data-jump-note="">
            {mark.note}
          </p>
        ) : null}
        {gone ? (
          <p className="text-muted-foreground" data-jump-gone="">
            {gone.words}
          </p>
        ) : null}
      </div>
      {gone && !gone.target ? null : (
        <Button type="button" variant="ghost" size="sm" data-jump-back="" onClick={onBack} className="h-auto shrink-0 gap-1 rounded px-1.5 py-0.5 text-xs">
          <Undo2 className="size-3" aria-hidden />
          Go back
        </Button>
      )}
      <IconButton label="Close" onClick={onClose} className="text-muted-foreground hover:text-foreground size-5 shrink-0 rounded">
        <X className="size-3.5" aria-hidden />
      </IconButton>
    </div>
  )
}
