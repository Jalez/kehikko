import { LoaderCircle, X } from 'lucide-react'

import { PLANNING_WORDS, type PlanningLine } from '@/shared/planning.ts'
import { IconButton } from './IconButton.tsx'

/**
 * The sub-spaces control while a Plan sub-spaces or Organize request is in hand (`src/shared/planning.ts`): it says
 * "Planning sub-spaces…" (or "Organizing sub-spaces…"), busy, and beside it an X that cancels the request. The state
 * is the server's (`ParentsView.planning`), so every page shows it and a reload keeps it; it ends when the space's
 * conversation has proposed a shape, when the person cancels, or when it fails, and the control is itself again.
 *
 * Drawn as the control is (`SubSpaces`): the same height, the word hidden under 640 pixels with the tooltip and the
 * accessible name saying it, and a sentence a press left standing open in the tooltip (`said`). While Cancel is in
 * hand the X is busy and a second press sends nothing.
 */
export function PlanningControl({
  line,
  name,
  said,
  cancelling,
  onCancel,
}: {
  line: PlanningLine
  /** The space's name ("Root" at Root). */
  name: string
  said: { text: string; tone: 'refused' | 'noted' } | null
  cancelling: boolean
  onCancel(): void
}) {
  const word = PLANNING_WORDS.busy(line.kind)
  const cancel = PLANNING_WORDS.cancel(line.kind)
  return (
    <span className="inline-flex shrink-0 items-center" data-sub-spaces-control="planning">
      <IconButton
        label={PLANNING_WORDS.busyLabel(line.kind, name)}
        about={PLANNING_WORDS.busyAbout(line.kind, name)}
        said={said}
        variant="ghost"
        size="sm"
        className="h-6 shrink-0 gap-1 rounded-r-none px-1.5 text-xs"
        data-sub-spaces="planning"
        data-sub-spaces-busy=""
        aria-busy
        aria-disabled
      >
        <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" />
        <span className="max-[640px]:hidden">{word}</span>
      </IconButton>
      <IconButton
        label={cancelling ? PLANNING_WORDS.cancelling : cancel}
        variant="ghost"
        size="sm"
        className="size-6 shrink-0 rounded-l-none px-0"
        data-sub-spaces-cancel=""
        aria-busy={cancelling ? true : undefined}
        aria-disabled={cancelling ? true : undefined}
        onClick={onCancel}
      >
        {cancelling ? <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" /> : <X aria-hidden className="size-3.5" />}
      </IconButton>
    </span>
  )
}
