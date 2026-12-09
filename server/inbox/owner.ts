import { LIMITS } from 'kehikot-module-protocol'

import { isHostEntry, isReservedId } from '../../src/shared/hostIds.ts'
import { isDismissed, isOpen, type Entry } from '../../src/shared/inbox.ts'
import type { Here } from '../messages/doorPlaces.ts'

/**
 * Whose Inbox items are a calling conversation's own (#588): ONE rule, read by `read_inbox` for its "raised by
 * this conversation" and by `close_my_items` for what it closes. They used to be two copies that drifted (one
 * asked for the token and refused the host's ids, the other did not), so an item could be marked as this
 * conversation's and then refused as not its own. Both ask this now, and nothing else.
 *
 * Who is calling comes only from the place token as the host resolved it (`Here`, `via: 'token'`: the token's
 * module and its record's conversation), never from anything the call says. An item is the caller's own when it
 * is open, not put away, not one of the host's, in the caller's project, of the token's module, and filed for
 * that conversation. The same at Root and at every depth: the place an item names plays no part.
 */

/** The conversation calling, as its place token resolves. */
export interface Owner {
  project: number
  module: string
  session: string
}

export const OWNER_SAYS = {
  noSession:
    'This call carries no conversation of an agent module: Kehikot knows whose items are whose only from the place token the module gave this conversation. Nothing was cleared.',
  noConversation: 'The place token names no conversation, so Kehikot cannot tell which items are yours. Nothing was cleared.',
} as const

/** The calling conversation, from its place token as the host resolved it; or why there is none. */
export function ownerOf(here: Here | null | undefined): Owner | { why: string } {
  if (!here || here.via !== 'token' || !here.module || !here.token || isReservedId(here.module)) return { why: OWNER_SAYS.noSession }
  const session = here.conversation ? here.conversation.slice(0, LIMITS.SHOW_ID) : ''
  if (!session) return { why: OWNER_SAYS.noConversation }
  return { project: here.project.id, module: here.module, session }
}

/** Whether an entry of `project` is the owner's own: what `read_inbox` marks and `close_my_items` closes. */
export const ownsItem = (owner: Owner | null, project: number, entry: Entry): boolean =>
  owner !== null
  && owner.project === project
  && isOpen(entry)
  && !isDismissed(entry)
  && !isHostEntry(entry)
  && entry.module === owner.module
  && entry.session === owner.session
