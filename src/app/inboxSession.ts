import { useEffect, useState } from 'react'
import type { ModuleContext, SharedShow } from 'kehikot-module-protocol'
import { withoutInboxShow } from '@/host/frozenContext.ts'
import { planGo, type Here, type Target } from '@/host/goToPlace.ts'
import { goesToConversation } from '@/shared/conversationPrompt.ts'
import { needing, type Entry } from '@/shared/inbox.ts'
import type { subjectOf } from '@/shared/subject.ts'

export const inboxShowNonce = () => `inbox-${crypto.randomUUID().replaceAll('-', '')}`

export interface InboxSession {
  module: string
  at: Here
  show: SharedShow
}

export function inboxHere(project: number | null, about: ReturnType<typeof subjectOf>, kehikko: string | null): Here {
  return { project, kehikko, epic: about.epic, parts: about.parts, scope: about.scope, space: about.space?.ids }
}

/** Use the reporting module's own session. An addressed relay is never routed as somebody else's conversation. */
export function inboxSession(entry: Entry, at: Here, nonce: string): InboxSession | null {
  if (!goesToConversation(entry) || !entry.session) return null
  const to = entry.question?.to
  if (to && (to.module !== entry.module || to.session !== entry.session)) return null
  return { module: entry.module, at, show: { subject: 'agent-session', id: entry.session, at: nonce } }
}

export function inboxSessionHere(session: InboxSession, here: Here): boolean {
  const at = session.at
  if (at.project !== here.project || at.kehikko !== here.kehikko) return false
  if (at.scope === 'project') return here.scope === 'project'
  if (at.space) return at.space.join('/') === (here.space ?? [here.epic, ...here.parts]).join('/')
  return here.scope !== 'project' && at.epic === here.epic &&
    at.parts.length === here.parts.length && at.parts.every(part => here.parts.includes(part))
}

/** Keep the intended session across remounts on this visit. A subsequent visit starts from the module's own view. */
export function useInboxSession(here: Here) {
  const [session, setSession] = useState<InboxSession | null>(null)
  const atSession = session && inboxSessionHere(session, here) ? session : null
  useEffect(() => {
    if (!atSession) setSession((current) => current === session ? null : current)
  }, [atSession, session])
  return [atSession, setSession] as const
}

/** The next waiting question in this space for each module, including a recorded alternate layout. */
export function questionsHere(entries: readonly Entry[], at: Here, target: Target): ReadonlyMap<string, Entry> {
  const questions = new Map<string, Entry>()
  if (at.project === null) return questions
  for (const entry of needing(entries)) {
    if (questions.has(entry.module) || !inboxSession(entry, at, 'offer')) continue
    const { steps } = planGo(entry, at, target)
    if (steps.some((step) => step.kind === 'highlight') && steps.every((step) => step.kind === 'highlight' || step.kind === 'kehikko')) {
      questions.set(entry.module, entry)
    }
  }
  return questions
}

/** Apply an exact show to the reporting module alone, on the validated destination layout. */
export function exactInboxShow(session: InboxSession | null, at: Here, placed: readonly { i: string }[]): InboxSession | null {
  return session && inboxSessionHere(session, at) && placed.some(({ i }) => i === session.module) ? session : null
}

/** Once a view becomes the outgoing copy, its exact instruction must not greet a different frame. */
export function contextsBeforeSwitch(
  contexts: Readonly<Record<string, ModuleContext>> | undefined,
  module: string | undefined,
): Readonly<Record<string, ModuleContext>> | undefined {
  const routed = module && contexts?.[module]
  return module && routed ? { ...contexts, [module]: withoutInboxShow(routed) } : contexts
}

/** Preserve the outgoing contexts while giving the arriving module its exact context for its first hello. */
export function handoffContexts(
  held: Readonly<Record<string, ModuleContext>> | undefined,
  incoming: Readonly<Record<string, ModuleContext>> | undefined,
  module: string | undefined,
): Readonly<Record<string, ModuleContext>> | undefined {
  const exact = module && incoming?.[module]
  return module && exact ? { ...held, [module]: exact } : held
}
