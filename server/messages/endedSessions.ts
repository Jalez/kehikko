import { LIMITS, type AgentMessage } from 'kehikot-module-protocol'

import type { Entry } from '../../src/shared/inbox.ts'

/**
 * Which of the sessions that wrote to a module have ended, for the module's `messages.mine` (protocol 2.193.0, #1029):
 * a page that shows what each session last reported lets it go then. Read from the one record of what sessions are
 * doing, the Inbox's entries. A session with an open entry that is not `done` is at work or waits for the person, and has
 * not ended; one whose every entry is done or closed ended when the last of them was; one with no entry is not said.
 * Pure.
 */
export function endedOf(entries: readonly Entry[], writers: readonly { module: string; session: string }[]): { module: string; session: string; at: string }[] {
  const when = new Map<string, number | null>()
  for (const entry of entries) {
    if (!entry.session) continue
    const key = keyOf(entry.module, entry.session.slice(0, LIMITS.SHOW_ID))
    const was = when.get(key)
    if (was === null) continue
    if (entry.closed === null && entry.state !== 'done') when.set(key, null)
    else when.set(key, Math.max(was ?? 0, entry.state === 'done' ? entry.entered : entry.closed!))
  }
  return writers.flatMap((one) => {
    const at = when.get(keyOf(one.module, one.session))
    return at ? [{ ...one, at: new Date(at).toISOString() }] : []
  })
}

/** The agent sessions that wrote to a module, once each, from all its messages. */
export function writersTo(module: string, messages: readonly AgentMessage[]): { module: string; session: string }[] {
  const wrote = messages.filter((one) => one.to.module === module && one.from.session)
  return [...new Map(wrote.map((one) => [keyOf(one.from.module, one.from.session!), { module: one.from.module, session: one.from.session! }])).values()]
}

const keyOf = (module: string, session: string): string => `${module}\u0000${session}`
