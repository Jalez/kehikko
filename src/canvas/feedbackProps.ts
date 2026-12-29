import type { Listing } from '@/host/feedback.ts'
import type { Rect } from '@/host/shellCapture.ts'

/**
 * What one module's feedback list holds, for whichever menu is showing it.
 *
 * One per Help menu, and wherever that menu's Feedback row is drawn — a container's "?" or the
 * Help section of its "⋯" — one reading and one dialog behind it, so the list is the same list
 * wherever it is opened from.
 */
export interface FeedbackState {
  listing: Listing | null
  /** The one line said instead of, or under, the list: reading, a refusal, or that there is none yet. */
  line: string | null
  /** The server said no repository is known for this module: `line` says why and what to do, and nothing can be sent. */
  nowhere: boolean
  /** The list is being read and there is nothing cached to show meanwhile. */
  loading: boolean
  /** Reading has gone on past `SLOW_AFTER_MS`. */
  slow: boolean
  /** Stop waiting for GitHub. */
  cancel(): void
  /** Reading stopped by the person: the list offers Try again. */
  stopped: boolean
  retry(): void
  /** The menu showing this opened or closed: read on the way in, stop reading on the way out. */
  opened(open: boolean): void
  writing: boolean
  write(writing: boolean): void
  /** A send landed: show what is cached now. */
  sent(): void
}

export type FeedbackDialogProps = {
  feedback: FeedbackState
  module: string
  name: string
  kehikko: string | null
  /** The space the project is in, its ids joined by `/`; null for Root. */
  space: string | null
  /** Where the module's container is in the window, for its screenshot; absent where there is no container (Kehikot itself). */
  frame?: () => Rect | null
}
