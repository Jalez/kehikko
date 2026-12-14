import { strictlyBelow } from 'kehikot-module-protocol'

/**
 * Re-filing an agent session under another space (Jalez/kehikko#817): the rules and the words, shared by the server
 * (`server/agents/refile.ts`, the door's `set_my_place` and `move_session`) and the page ("Move to space…"). Pure.
 *
 * A session's place is its agent module's record (CLAUDE.md, "A conversation's place"): the host never writes it, it
 * ASKS the module with `conversations.finder`'s `bring`, a compare-and-set from where it is to where it goes. Three
 * may ask, each with its rule, all in the session's own project and only into a space that exists:
 *
 *  - `self`: the session itself, with `set_my_place` — anywhere in its project.
 *  - `parent`: the conversation of a parent space, with `move_session` — a session strictly below its space, to a
 *    space strictly below its space (its powers reach only there, as `start_in_space`'s do).
 *  - `person`: the person, with "Move to space…" in the session's container's menu — anywhere in its project.
 */

/** Who asks: the session itself, a parent space's conversation (by its space's ids), or the person. */
export type Refiler = { by: 'self' } | { by: 'parent'; space: readonly string[] } | { by: 'person' }

/** The three ways, said wherever a re-filing is refused or cannot be done here. */
export const REFILE_WAYS =
  'A session is moved to another space of its project three ways: by itself, with set_my_place; by the conversation of a '
  + 'parent space, with move_session, for a session below that space; or by the person, with “Move to space…” in the '
  + 'Container menu of the module that runs it.'

/** The space a path names, in words: its ids, or Root. */
const said = (ids: readonly string[]): string => (ids.length ? ids.join('/') : 'Root')

/**
 * Why `who` may not move a session from `from` (its space now; null when it is filed under none) to `to`, or null
 * when it may. The project and whether `to` exists are judged before this; this is only who reaches what.
 */
export function refileRefusal(who: Refiler, from: readonly string[] | null, to: readonly string[]): string | null {
  if (who.by !== 'parent') return null
  const top = who.space
  if (from === null || !strictlyBelow(top, from)) {
    return `That session is not below your space (${said(top)}): it is in ${from === null ? 'no space' : said(from)}. ${REFILE_WAYS}`
  }
  if (!strictlyBelow(top, to)) {
    return `${said(to)} is not below your space (${said(top)}): a parent moves sessions only within its own subtree. ${REFILE_WAYS}`
  }
  return null
}

/** The same space, by ids. */
export const sameIds = (a: readonly string[] | null, b: readonly string[] | null): boolean =>
  a !== null && b !== null && a.length === b.length && a.every((id, i) => id === b[i])

/** What a done move says: the session by name and id, and where it is now. */
export function refiledSaid(name: string, session: string, to: readonly string[], toName: string, runs: number): string {
  const where = to.length ? `${toName} (${to.join('/')})` : `${toName}, the root space`
  const followed = runs ? ` ${runs === 1 ? 'Its run follows' : `Its ${runs} runs follow`} it there.` : ''
  return `${name} ${session} is filed under ${where} now: its Inbox items and its parent's news follow it.${followed}`
}
