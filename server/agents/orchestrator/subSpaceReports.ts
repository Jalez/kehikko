import { LIMITS, inSubtree, strictlyBelow, type AgentMessage } from 'kehikot-module-protocol'

import type { Entry } from '../../../src/shared/inbox.ts'
import { mayRead, type Reader } from '../../messages/agentMessages.ts'

/**
 * The reports conversations in a parent's sub-spaces sent (#688): what `read_orchestration` lists, and what a watch for
 * a report waits for (`watch.ts`). A wake names none of them: a report to the parent is delivered to it.
 *
 * A report is listed for a conversation only when `read_messages` lists it for that conversation (`mayRead`, the rule
 * `AgentMessages.read` holds every message to), never one addressed to the person, another session or another place.
 *
 * Everything here is read from what the host holds already: the project's messages as the watch keeps them
 * (`watchedMessages` in `server.ts`, read again only when a message came) and the Inbox's open entries in memory.
 * No module is asked and no file is read.
 */

/** A report a conversation sent: its message id, who sent it (the registered name) and its session id. */
export interface ReportSeen {
  id: number
  from: string
  session: string
}

/** A report as `read_orchestration` says it, with the space it was sent from. */
export interface SubSpaceReport extends ReportSeen {
  space: string[]
}

/** The space a message's sender was placed in when it sent, by its ids; null when it was placed in none. */
import { senderSpace } from '../../messages/questionDelivery.ts'
export { senderSpace }

/**
 * Whether a conversation sent it: a session of a module that runs conversations (`runsAgents`: it delivers messages to
 * them, AGENT_DELIVERY), never the person. A tool module a conversation called (a queue, a monitor) sends with that
 * conversation's token and place, so its message carries a session and a sub-space too; it is that module's word, not
 * news of the sub-space (#697: a new parent was told of 65 of them).
 */
export const fromAConversation = (one: AgentMessage, runsAgents: (module: string) => boolean): boolean => one.from.session !== null && !one.from.person && runsAgents(one.from.module)

/** A question about a module asked once per module for one read, not once per message. */
export function onceEach(ask: (module: string) => boolean): (module: string) => boolean {
  const known = new Map<string, boolean>()
  return (module) => known.get(module) ?? known.set(module, ask(module)).get(module)!
}

/**
 * A parent's conversation as a reader, from what is held: its module and session (its row), its space (its row's,
 * which is where it claimed it), and its kehikko as its own open Inbox entry says (null when it has none: a message
 * to a place on a named kehikko is then not taken as its). The same `Reader` `read_messages` makes from its token.
 */
export function parentReader(self: { module: string; session: string }, space: readonly string[], entries: readonly Entry[]): Reader {
  const session = self.session.slice(0, LIMITS.SHOW_ID)
  const own = entries.find((one) => one.module === self.module && one.session?.slice(0, LIMITS.SHOW_ID) === session)
  return { module: self.module, session: self.session, epic: space[0] ?? null, parts: space.slice(1, 2), space: [...space], kehikko: own?.place?.kehikko ?? null }
}

/** Where the reports are from: a space or below it (`within`), or strictly below it (`below`). */
export type ReportsFrom = { within: readonly string[] } | { below: readonly string[] }

const fromThere = (from: ReportsFrom, sender: string[]): boolean =>
  'within' in from ? inSubtree(from.within, sender) : strictlyBelow(from.below, sender)

/**
 * The reports conversations sent from `from` since then, oldest first: a conversation's (a session's, never a
 * module's own or the person's). With `reader`, only those it may read.
 */
export function subSpaceReports(
  all: readonly AgentMessage[],
  from: ReportsFrom,
  since: number,
  reader?: Reader,
  runsAgents: (module: string) => boolean = () => true,
): SubSpaceReport[] {
  const out: SubSpaceReport[] = []
  for (const one of all) {
    if (one.kind !== 'report' || !fromAConversation(one, runsAgents) || Date.parse(one.at) < since) continue
    const space = senderSpace(one)
    if (space === null || !fromThere(from, space)) continue
    if (reader && !mayRead(one, reader)) continue
    out.push({ id: one.id, from: one.from.name, session: one.from.session!.slice(0, LIMITS.SHOW_ID), space })
  }
  return out.sort((a, b) => a.id - b.id)
}

/** What came of a watch for a report: one the parent's own delivery tells it of, or one it is not told of otherwise. */
export type Reported = 'delivered' | 'unseen' | 'pending'

/**
 * Whether a report came from `space` or below it since then, and whether the parent is told of one by its delivery: it
 * may read it, and it is for it or its place. One to the whole project wakes no idle session (`whomFor`), so it counts
 * as not told. Null when none came.
 */
export function reportedTo(all: readonly AgentMessage[], space: readonly string[], since: number, reader: Reader | null, runsAgents?: (module: string) => boolean, shown?: (id: number) => boolean | 'pending'): Reported | null {
  const came = subSpaceReports(all, { within: space }, since, undefined, runsAgents)
  if (!came.length) return null
  const told = new Set(reader ? subSpaceReports(all.filter((one) => !one.to.project), { within: space }, since, reader, runsAgents).map((one) => one.id) : [])
  const states = [...told].map(id => shown?.(id) ?? true)
  if (states.includes(true)) return 'delivered'
  return states.includes('pending') ? 'pending' : 'unseen'
}
