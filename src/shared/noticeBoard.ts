import { LIMITS, type ActivityItem, type Notice } from 'kehikot-module-protocol'

import { isHostQuestion, moduleSaid } from './hostIds.ts'

/**
 * A project's notice board (protocol 2.114.0), as both halves of the host spell it. The board itself is
 * the server's (`server/notices/`); what is here is the one thing of it the Inbox holds: a notice whose
 * author proposes to keep it, as an item of the host's own list.
 *
 * The item's id names the notice AND the `rev` it was filed at, so the text a person reads and the rev
 * their Keep names cannot come apart: a changed notice is another item.
 */

/** The host's own Inbox list the proposals are in. Never quiet and never muted; no sound and no toast. */
export const NOTICES_MODULE = 'kehikko.notices'
export const NOTICES_BY = 'Notice board'

/**
 * Who the host's own message is from when a session's work met a notice, under the marker
 * `⟦Notices · report #N⟧`. Its own id, so that muting it in "Messages to agents" mutes this alone.
 */
export const NOTICES_FROM = { module: 'kehikot.host.notices', name: 'Notices' } as const

const ITEM = /^notice:([1-9]\d{0,14}):([1-9]\d{0,14})$/

export const proposalItemId = (notice: { id: number; rev: number }): string => `notice:${notice.id}:${notice.rev}`

/** The notice and the rev an Inbox entry the host wrote proposes to keep, or null for any other entry. */
export function proposalOf(entry: { module: string; id: string; origin: string }): { id: number; rev: number } | null {
  const read = isHostQuestion(entry, 'keep') ? ITEM.exec(entry.id) : null
  return read ? { id: Number(read[1]), rev: Number(read[2]) } : null
}

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)

/**
 * A proposal as the Inbox's item: the notice's words as text, and who asks. A page draws the whole text
 * from the board. `done` and low: Keep, Decline and Reply stay where it is drawn, but a notice never
 * needs the person, so it is in no count of what does and Next never goes to it.
 */
export function proposalItem(notice: Notice): ActivityItem {
  return {
    id: proposalItemId(notice),
    state: 'done',
    priority: 'low',
    label: clip(`Keep this notice? ${notice.text}`, LIMITS.ACTIVITY_LABEL),
    detail: clip(`Proposed by ${moduleSaid(notice.from.module, notice.from.name)}. Kept, it stands for every agent it is for until you end it; otherwise it ends by itself.`, LIMITS.ACTIVITY_DETAIL),
    since: Date.parse(notice.at),
  }
}
