import type { MutableRefObject } from 'react'

import type { NextTold } from '@/host/inboxDoor.ts'
import type { InboxSignal } from '@/host/presses.ts'
import { foundKey } from '@/shared/inbox.ts'
import type { InboxOrder } from '@/shared/inboxLine.ts'

/**
 * Opening the Inbox at one line for an agent's `jump` with `inbox` (Jalez/kehikko#743): the Inbox module is told to
 * go to it as Next goes (`kehikot.inbox`, `next`), which opens the row with its buttons and lights it; its own
 * `inbox.open` of that item then counts as the person's press for a few seconds, as Next's does (`NextTold`). The
 * Inbox container on this kehikko gets the keyboard; with none placed, the bar's Inbox opens and is told once its
 * frame is there. A line that is a conversation's question is gone to as its own Go to it goes instead. Set by `useInboxWiring` (one page, one Inbox), called by the jump (`useProjectSwitch`).
 */
export const inboxGo: { current: ((line: InboxOrder['inbox']) => string | null) | null } = { current: null }

/** How long the bar's Inbox is waited for, a try every `TRY_MS`. */
const TRY_MS = 150
const TRIES = 20

export interface InboxGoInputs {
  /** Go to a line that is a conversation's question, as its Go to it does: whether it was one. */
  toConversation?(line: InboxOrder['inbox']): boolean
  /** The module that shows the Inbox, or null. */
  inboxModule: { id: string } | null
  placedHere: boolean
  projectId: number | null
  rev: number
  presses: { inbox(id: string, signal: InboxSignal): boolean }
  focusInbox(): void
  setInboxOpen(open: boolean): void
  nextToldRef: MutableRefObject<NextTold | null>
}

/** Keep `inboxGo` pointed at this page's Inbox. Null from it: gone there; a sentence: why not. */
export function useInboxGo({ inboxModule, placedHere, projectId, rev, presses, focusInbox, setInboxOpen, nextToldRef, toConversation }: InboxGoInputs): void {
  const module = inboxModule?.id ?? null
  inboxGo.current = (line) => {
    if (toConversation?.(line)) return null
    if (line.prompt) return 'That permission prompt is no longer waiting. Check the current Inbox.'
    if (!module) return 'This page has no Inbox to show the line in.'
    const next = { module: line.module, id: line.id, ...(line.project !== projectId ? { project: line.project } : {}) }
    const send = () => {
      nextToldRef.current = { module, key: foundKey({ project: line.project, entry: line }), at: Date.now() }
      return presses.inbox(module, { kind: 'next', rev, next })
    }
    if (placedHere) {
      focusInbox()
      return send() ? null : 'The Inbox on this kehikko is not answering right now.'
    }
    setInboxOpen(true)
    let tries = 0
    // kehikot-polling: allow tries to hand the Inbox its target while it opens, at most TRIES times, then stops
    const timer = setInterval(() => {
      if (send() || ++tries >= TRIES) clearInterval(timer)
    }, TRY_MS)
    return null
  }
}
