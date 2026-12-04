import { SERVICE_SESSION, agentTaskView } from 'kehikot-module-protocol'

import { keyOf, spacesOfPlace } from '../shared/spaces.ts'
import type { AgentView } from '../shared/agentViews.ts'
import { needsPerson, threadOf, type Entry } from '../shared/inbox.ts'
import { goesToConversation } from './goToIt.ts'

export { VIEW_CONTRACT, keepsContract, type AgentView } from '../shared/agentViews.ts'

/**
 * The Spaces Map's side panel (protocol 2.121.0, design §4 "Side panel"): the agent sessions of one node, and which
 * of them the panel frames. Each agent module in a kehikko is its own session, known here only by the Inbox record's
 * entries that name it (`session`, protocol 2.120.0) and are placed in the node's space.
 *
 *  - One or more WAIT for the person (a live question in its conversation): the panel frames the module's
 *    `agent.tasks` view of the first, "1 of N" with ◂ ▸ across all that wait.
 *  - None waits: a list, "kehikko · agent module · last line", and the person opens one. The last line is the
 *    session's newest Inbox activity text (its label) — never anything of the conversation itself.
 *  - A module whose view is older than the contract (`VIEW_CONTRACT`), or that has none, cannot be framed: the panel
 *    says so in one line and offers to go to the kehikko instead (`cannotShow`).
 *
 * Pure: the entries, the views and the state are passed in.
 */

/** The most characters of a session id put in a view's address; a longer one is not framed. */
export const SESSION_MOST = 256

/** The most characters of a last line drawn in the list. */
export const LAST_MOST = 140

/** One session of a node: one agent module's conversation in one kehikko. */
export interface PanelSession {
  /** `threadOf` its entries: module and session. */
  key: string
  module: string
  /** The module as the person reads it (the by-line of its newest entry). */
  name: string
  session: string
  /** The kehikko its entries were placed on, by key; null when they named none. */
  kehikko: string | null
  /** Its newest Inbox activity text, one line, clamped. */
  last: string
  /** When that was, ms. */
  at: number
  /** Its question for the person, when one waits: the entry Go to it would land on. */
  waiting: Entry | null
  /** Its newest entry, for going to its place. */
  newest: Entry
}

/** Whether an entry is placed in exactly this space (by its `space`, or by its epic and parts). */
const placedIn = (entry: Entry, key: string): boolean => spacesOfPlace(entry.place).some((ids) => keyOf(ids) === key)

/** One line of activity text: whitespace folded, clamped to `LAST_MOST`. */
export function oneLine(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length <= LAST_MOST ? line : `${line.slice(0, LAST_MOST - 1)}…`
}

/**
 * The sessions of a node (its space's path): every module conversation the record holds an entry about placed there,
 * newest activity first; waiting ones carry the question, oldest first among them (`waitingOf`).
 */
export function sessionsAt(entries: readonly Entry[], path: readonly string[]): PanelSession[] {
  const key = keyOf(path)
  const by = new Map<string, Entry[]>()
  for (const entry of entries) {
    const thread = threadOf(entry)
    if (!thread || !entry.session || !placedIn(entry, key)) continue
    const list = by.get(thread)
    if (list) list.push(entry)
    else by.set(thread, [entry])
  }
  const out: PanelSession[] = []
  for (const [thread, list] of by) {
    const newest = list.reduce((a, b) => (b.entered > a.entered ? b : a))
    const asks = list.filter((one) => goesToConversation(one) && needsPerson(one))
    const waiting = asks.length ? asks.reduce((a, b) => (b.entered > a.entered ? b : a)) : null
    out.push({
      key: thread,
      module: newest.module,
      name: newest.name || newest.module,
      session: newest.session!,
      kehikko: newest.place?.kehikko ?? null,
      last: oneLine(newest.label),
      at: newest.entered,
      waiting,
      newest,
    })
  }
  return out.sort((a, b) => b.at - a.at || a.key.localeCompare(b.key))
}

/** The sessions that wait for the person, the one waiting longest first: the order ◂ ▸ steps through. */
export const waitingOf = (sessions: readonly PanelSession[]): PanelSession[] =>
  sessions.filter((one) => one.waiting).sort((a, b) => a.waiting!.entered - b.waiting!.entered || a.key.localeCompare(b.key))

/**
 * What the person did in the panel: a session they opened from the list (or Go to it named, or the panel framed and so
 * holds on to while its question is answered), where ◂ ▸ stand, and whether they went back to the list (← Sessions).
 */
export interface PanelState {
  pinned: string | null
  wheel: number
  listing: boolean
}

export const NO_PANEL: PanelState = { pinned: null, wheel: 0, listing: false }

/** What the panel shows: a session (with its place among the waiting, `index` -1 when it waits not), or the list. */
export type PanelShows = { kind: 'session'; session: PanelSession; index: number; of: number } | { kind: 'list' }

export function panelShows(sessions: readonly PanelSession[], state: PanelState): PanelShows {
  const waiting = waitingOf(sessions)
  const pinned = state.pinned === null ? undefined : sessions.find((one) => one.key === state.pinned)
  if (pinned) return { kind: 'session', session: pinned, index: waiting.indexOf(pinned), of: waiting.length }
  if (state.listing || !waiting.length) return { kind: 'list' }
  const index = Math.min(Math.max(0, state.wheel), waiting.length - 1)
  return { kind: 'session', session: waiting[index]!, index, of: waiting.length }
}

/**
 * ◂ (-1) or ▸ (+1) across the waiting, round, and that one held. From a session that waits no more (its question was
 * just answered), ▸ is the first waiting and ◂ the last.
 */
export function stepWheel(state: PanelState, sessions: readonly PanelSession[], by: -1 | 1): PanelState {
  const waiting = waitingOf(sessions)
  const n = waiting.length
  if (!n) return { ...state, listing: true, pinned: null }
  const shows = panelShows(sessions, state)
  const index = shows.kind === 'session' ? shows.index : -1
  const next = index >= 0 ? (index + by + n) % n : by === 1 ? 0 : n - 1
  return { pinned: waiting[next]!.key, wheel: next, listing: false }
}

/** The person opened one session (from the list, or Go to it named it): it is held. */
export const openSession = (key: string): PanelState => ({ pinned: key, wheel: 0, listing: false })

/** ← Sessions: the list, whatever waits. */
export const backToList = (state: PanelState): PanelState => ({ ...state, pinned: null, listing: true })

/**
 * The state after the panel showed a session: held, so that answering its question (which ends its waiting) does not
 * swap the frame away under the person's hands. Unchanged when it already is.
 */
export function holdShown(state: PanelState, shows: PanelShows): PanelState {
  if (shows.kind !== 'session' || state.pinned === shows.session.key) return state
  return { pinned: shows.session.key, wheel: Math.max(0, shows.index), listing: false }
}

/** Whether a session id may be put in an address at all: some text, not too long, no control character. */
export function framableSession(session: string): boolean {
  return session.length > 0 && session.length <= SESSION_MOST && !/[\u0000-\u001f\u007f]/.test(session)
}

/**
 * The address of a module's view of one session: its `view` with the session URL-encoded where `{session}` is
 * (`agentTaskView`), on the module's entry — and only on that origin. Null for a view without `{session}`, a session
 * that cannot be framed, or an address that would leave the module's origin.
 */
export function viewAddress(entry: string, view: string, session: string): string | null {
  if (!view.includes(SERVICE_SESSION) || !framableSession(session)) return null
  try {
    const base = new URL(entry)
    const at = new URL(agentTaskView({ view }, session), base)
    return at.origin === base.origin ? at.toString() : null
  } catch {
    return null
  }
}

/** The line for a module the panel cannot frame, before "Open kehikko". */
export const cannotShow = (name: string): string => `${name} can't show this conversation here yet.`

/** Whether a session's module is framed in the panel: it has a view that keeps the contract. */
export const framedIn = (views: ReadonlyMap<string, AgentView>, module: string): boolean => views.get(module)?.current === true

/** What the list says of a session: "kehikko · module", then its last line. */
export function listLine(session: PanelSession, kehikkoName: (key: string) => string | null): { title: string; last: string } {
  const where = session.kehikko === null ? null : (kehikkoName(session.kehikko) ?? session.kehikko)
  return { title: [where, session.name].filter(Boolean).join(' · '), last: session.last || 'Nothing said yet.' }
}

/** Keep the last `most` framed sessions, the current one first: one live and one kept warm. */
export function keptWarm(was: readonly string[], current: string | null, most = 2): string[] {
  if (current === null) return [...was].slice(0, most)
  return [current, ...was.filter((one) => one !== current)].slice(0, most)
}

/**
 * Where Inbox Go to it on an entry opens the Map (protocol 2.121.0): a module's question, of a module whose view the
 * panel frames, naming a space — its node, and the session to frame there. Null otherwise: the place is gone to as ever.
 */
export function mapGoTarget(entry: Entry, views: ReadonlyMap<string, AgentView>): { path: string[]; thread: string | null } | null {
  if (!goesToConversation(entry) || !framedIn(views, entry.module)) return null
  const path = spacesOfPlace(entry.place)[0]
  return path ? { path, thread: threadOf(entry) } : null
}
