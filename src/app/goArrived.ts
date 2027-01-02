import { useCallback, useEffect, useLayoutEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import { shownId } from '@/host/inboxDecisionKeys.ts'
import { currentPrompt, promptRevision } from '@/shared/conversationPrompt.ts'
import { captured, focusWhenReleased, goesToConversation, missedSaid, trackLandingKeys, waitForLanding } from '@/host/goToIt.ts'
import { inboxSession, inboxShowNonce, type InboxSession } from './inboxSession.ts'
import type { GoToPlaceDeps } from '@/canvas/useGoToPlace.ts'
import { postWent } from '@/host/inboxClient.ts'
import type { Presses } from '@/host/presses.ts'
import { moduleSaid } from '@/shared/hostIds.ts'
import type { Entry } from '@/shared/inbox.ts'
import type { InboxLine } from '@/shared/inboxLine.ts'

/** The page's open entries of a project: the open project's, or another's it holds. */
export function entriesIn(inbox: { open: readonly Entry[]; others: readonly { project: { id: number }; entries: readonly Entry[] }[] }, project: number, open: number | null): readonly Entry[] {
  if (project === open) return inbox.open
  return inbox.others.find((one) => one.project.id === project)?.entries ?? []
}

/**
 * What telling a module its item was gone to is, once the host is there. Go to it on a module's question
 * (protocol 2.120.0, `host/goToIt.ts`): what of its conversation is open is captured NOW, at the press; the
 * page is asked to land on the question, and the container gets the keyboard once the key that pressed is
 * let go. The captured entries are cleared only when the page landed (or, a module before 2.120.0, said
 * nothing); a go that did not reach it clears none. Any other item: the module is told, as before. `say` is told when the page could not open it.
 */
export function tellArrived(presses: Presses, entry: Entry, entries: readonly Entry[], project: number, say: (text: string) => void, request?: {
  showAt?: string
  sent(): void
  expired(): void
}): (stillThere?: () => boolean) => void {
  if (!goesToConversation(entry)) return () => void presses.opened(entry.module, entry.id)
  const keys = captured(entries, entry)
  return (stillThere: () => boolean = () => true) => {
    const until = Date.now() + 10_000
    const tryOpen = () => {
      if (!stillThere()) return
      const focus = presses.openConversation(entry.module, entry.id, landing, request?.showAt)
      if (focus) {
        request?.sent()
        focusWhenReleased(() => { if (stillThere()) focus() })
      } else if (Date.now() < until) {
        setTimeout(tryOpen, 100) // kehikot-polling: allow this explicit handoff to wait for its frame, with a deadline
      } else {
        request?.expired()
        say(`${moduleSaid(entry.module, entry.name)} did not open the conversation. It still waits for you.`)
      }
    }
    const landing = (protocol: string | null | undefined) => waitForLanding(keys, (went) => void postWent(project, went), (gone) => {
      const missed = missedSaid(gone, moduleSaid(entry.module, entry.name))
      if (missed && stillThere()) say(missed)
    }, undefined, undefined, protocol)
    tryOpen()
  }
}

/** `jump` with `inbox` at a conversation's question: gone to as its own Go to it, when the page holds it; false for any other line. */
export function goToQuestion(entries: readonly Entry[], line: InboxLine, go: (entry: Entry) => void): boolean {
  const entry = entries.find((one) => one.module === line.module && (one.id === line.id || shownId(one) === line.id) && goesToConversation(one) && (!line.prompt || currentPrompt(one, line.prompt)))
  if (entry) go(entry)
  return !!entry
}

/** Keep the Inbox's explicit route and transient landing together while the destination is reached. */
export function useInboxHandoff(
  presses: Presses,
  inbox: Parameters<typeof entriesIn>[0] & { snapshotOf(project: number): readonly Entry[] },
  projectId: number | null,
  setSession: Dispatch<SetStateAction<InboxSession | null>>,
  whenShown: { readonly current: (then: () => void) => void },
  say: (text: string) => void,
) {
  useEffect(trackLandingKeys, [])
  const latest = useRef(0)
  const pending = useRef<{ session: InboxSession; entry: Entry; project: number } | null>(null)
  const inboxNow = useRef(inbox)
  inboxNow.current = inbox
  const cancel = useCallback(() => {
    latest.current++
    pending.current = null
    setSession(null)
  }, [setSession])

  const currentEntry = useCallback((entry: Entry, project: number) => {
    if (!goesToConversation(entry)) return true
    const revision = promptRevision(entry)
    return inboxNow.current.snapshotOf(project).some((item) =>
      item.module === entry.module && item.id === entry.id && currentPrompt(item, revision))
  }, [])
  const removePending = useCallback((session: InboxSession) => {
    if (pending.current?.session !== session) return
    pending.current = null
    setSession((current) => current === session ? null : current)
  }, [setSession])
  useLayoutEffect(() => {
    const route = pending.current
    if (route && !currentEntry(route.entry, route.project)) removePending(route.session)
  }, [inbox, currentEntry, removePending])

  const arrived: NonNullable<GoToPlaceDeps['arrived']> = (entry, later, project, destination, stillThere) => {
    const handoff = ++latest.current
    const isCurrent = () => currentEntry(entry, project)
    const session = isCurrent() ? inboxSession(entry, destination, inboxShowNonce()) : null
    pending.current = session ? { session, entry, project } : null
    setSession(session)
    const request = session ? {
      showAt: session.show.at,
      sent: () => { if (pending.current?.session === session) pending.current = null },
      expired: () => removePending(session),
    } : undefined
    const tell = tellArrived(presses, entry, entriesIn(inbox, project, projectId), project, say, request)
    const open = () => tell(() => handoff === latest.current && stillThere() && isCurrent())
    if (later) window.setTimeout(() => whenShown.current(open), 300)
    else whenShown.current(open)
  }
  return { arrived, cancel, currentEntry }
}
