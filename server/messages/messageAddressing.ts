import type { MessageKeys } from './messageKeys.ts'
import { LIMITS, messageSendResult, type MessageTo } from 'kehikot-module-protocol'

import { OUTSIDE, OUTSIDE_LIMIT_SAID } from '../../src/shared/outside.ts'

import type { AgentMessages, Extras, Reader, Sender, SessionKey } from './agentMessages.ts'
import { sessionIdOf } from './agentMessages.ts'
import type { EndedOf } from './mineAnswer.ts'
import type { Whom } from './knockWhom.ts'
import { addressRefused, knownElsewhere, knownIn, unreadTokens } from './addresses.ts'
import { addressHeld, projectByUid, type Here } from './doorPlaces.ts'
import type { Database } from 'bun:sqlite'
import { replyAddress } from './replyAddress.ts'
import type { RouteTable } from '../base/routes.ts'
import { projectById, type Project } from '../projects/projects.ts'

/**
 * Messages between agent sessions (protocol 2.41.0): who may send and read,
 * and the page's read-only view. The record is `agentMessages.ts`.
 *
 *  - `messages.send` / `messages.read`, from a module's SERVER through
 *    `/host/server-ask` (`serverAsk.ts` hands them here after the pass and the
 *    grant): the session is the one the call's `token` names, and it must be a
 *    token THIS module issued. The project is the token's — a call cannot name
 *    another, so sessions read and send within their own project only. The
 *    sender is stamped from the token's record: module, registered name,
 *    session, place.
 *  - `outside.send` / `outside.read` (#469), from the host's own door alone
 *    (`doorMessages.ts`), for a conversation with no token that named its place
 *    with `set_my_place`: the sender is the CONNECTION (`src/shared/outside.ts`),
 *    the project the one it named, and it reads only its own mail. No module's
 *    server reaches either, and nothing a call says becomes part of the stamp.
 *  - `messages.notify` (protocol 2.54.0), from a module's SERVER: its own
 *    notice to the one session whose token came with its request — any
 *    module's token, since a session hands it to every door it calls. Sent to
 *    that session only, stamped with no session and the asker's place.
 *  - `messages.tell` (protocol 2.75.0), from a module's SERVER naming its
 *    project: its own news to every session at a place (an epic, some of its
 *    parts, a kehikko), stamped with no session and that place. Each session
 *    there is handed at most one from the module a minute; what comes faster
 *    is merged into one digest at the minute's end (`agentMessages.ts`).
 *  - `messages.notifySession` (protocol 2.81.0), from a module's SERVER under
 *    `sessions:observe`: its own notice to one session named by its own id,
 *    found among the sessions this host has seen lately through their tokens
 *    (`saw`); one it does not know is declined. Then as `notify`.
 *  - `POST /host/place` with `messages: true` (`placeRoutes.ts`): the session's
 *    unread, handed for its notes and counted delivered (`forNotes`).
 *  - `GET  /host/messages?project=N[&limit=]` — every message of the project,
 *    newest first, for the person's view. A read, like `/host/inbox`.
 *  - `POST /host/messages/clear` — the person clears them. `PAGE_ONLY`. No MCP
 *    tool sees, deletes or clears; an agent reads only its own through its
 *    module.
 *  - `POST /host/messages/mute` — the person's "Messages to agents" switch for
 *    one module in one project (`messageMutes.ts`). `PAGE_ONLY`; no MCP tool
 *    mutes or unmutes. A muted module's OWN messages (`notify`, `tell`, a
 *    page's `post`) are declined with `MUTED_SAYS`, kept nowhere and wake nothing; the
 *    person's (`say`) and a session's (`send`) are never muted.
 *
 * Nothing here acts on what a message says: no tool, no press, no wake but
 * "the messages changed, read them again".
 */

export interface MessageDeps {
  /** What a sending session's message keys became (`messageKeys.ts`, protocol 2.174.0, #795). Absent: keys are not kept. */
  keys?: Pick<MessageKeys, 'sent' | 'keep'>
  db: Database
  messages: AgentMessages
  /** The place behind a token, as its module's record says now (`placeDesk.resolve`). */
  resolve(token: string): Promise<{ here: Here | null }>
  /** A module's registered name, for the sender's by-line: the host names no module itself. */
  nameOf(module: string): string | null
  /**
   * The project's messages changed: pages read them again, and the modules that deliver are knocked on — only
   * `whom`, when given: the modules, and the one session of each where a message was for one (#548, `knockWhom.ts`).
   * `[]`: knock nobody (nothing to deliver).
   */
  changed(project: number, whom?: readonly Whom[], id?: number): void
  claims?: ReturnType<typeof import('./deliveryClaims.ts').deliveryClaims>
  questionStatus?(project: number, id: number): { open: boolean; said: string } | undefined
  deliveryStatus?(project: number, folded: boolean): unknown
  /** Whether a project with this id is held here (2.50.0: a page names one by id). */
  hasProject?(project: number): boolean
  /** Whether a module is registered here, one registered since the last sweep too (`modules/newcomers.ts`). */
  known?(module: string): boolean | Promise<boolean>
  /** Whether its manifest, as the last sweep read it, asks for the capability. */
  may?(module: string, capability: string): boolean
  /** Whether the person allowed this module to send as them, as this host saw it (`personGrants.ts`). */
  granted?(module: string): boolean
  /** The id of the project held at a folder `/host/server-ask` already found (2.75.0, `messages.tell`). */
  projectIdAt?(root: string): number | null
  /** Injected by tests: the timer that says the messages changed when held news is due. */
  setTimer?(run: () => void, ms: number): unknown
  /**
   * Whether a session is in a turn now, by what the host already records of it (the Inbox's entry for its
   * conversation): true working, false not, null when nothing says. Absent: nothing says.
   */
  working?(project: number, session: SessionKey): boolean | null
  /** Protocol 2.193.0. Which of these sessions have ended, and when (`endedSessions.ts`). Absent: none is said. */
  ended?: EndedOf
  /** The question a session waits on the person for, as the Inbox holds it (`decisionAnswers.ts`, #694); null for none. */
  decision?(project: number, session: SessionKey): string | null
}

/** Who the host's own word to one session is from (`hostSay`): Kehikot, under the host's id. */
export const ORCHESTRATION_FROM = { module: 'kehikot.host', name: 'Kehikot' } as const

/** What a message's params carry beside the body (protocol 2.50.0). */
export const extrasOf = (data: { kind?: Extras['kind']; choices?: string[]; replyTo?: number; once?: boolean }): Extras => ({
  ...(data.kind !== undefined ? { kind: data.kind } : {}),
  ...(data.choices !== undefined ? { choices: data.choices } : {}),
  ...(data.replyTo !== undefined ? { replyTo: data.replyTo } : {}),
  ...(data.once !== undefined ? { once: data.once } : {}),
})

/** What a server question about messages came to: an answer, or a refusal of the project (another host may hold the token). */
export type MessageAsked =
  | { ok: true; data: unknown }
  | { ok: false; refused: 'project'; error: string }
  | { ok: false; reason: 'failed'; error: string }

export const MESSAGE_ROUTE_SAYS = {
  noSession: 'This host holds no session behind that token, so it keeps no messages for it.',
  notYours: 'That token was issued by another module: a module sends and reads only for the sessions it runs. Nothing was done.',
  noPlace: 'The module that issued that token has no record of its session just now, so there is no sender to stamp. Nothing was done.',
  page: 'Messages are an agent session’s, sent and read by the module that runs it through its server (askHost). A page has no session.',
  noProject: 'This call is standing in no project this host holds, so there are no messages to read or send.',
  module: 'This host has no module registered under that id.',
  notAsked: (capability: string) => `This module’s manifest does not ask for ${capability} (declares.uses), so this host does not send it.`,
  notAllowed: 'The person has not allowed this module to send messages as them: they turn it on in its settings, in this host. Nothing was sent.',
  noPress: 'A message as the person goes only on their press in this module, and none came with it. Nothing was sent.',
  outsideGone: 'No conversation outside Kehikot is held at that address any more (it ended, connected again, or the address is mistyped). Nothing was sent.',
  outsideEach: 'Conversations outside Kehikot are each reached at their own address (to: { session }), never all at once. Nothing was sent.',
  outsideLong: `${OUTSIDE_LIMIT_SAID} Nothing was sent.`,
  unknownSession: 'This host has not seen an agent session by that id lately: no module that runs agent sessions has filed it. Nothing was sent.',
} as const

/** How many sessions the host remembers by id for `messages.notifySession`; the least recently seen go first. */
export const SESSIONS_SEEN_MAX = 2000

export const reply = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

export const sentSaid = (sent: { ok: true; id: number } | { ok: false; why: string }): { ok: true; data: unknown } => ({ ok: true, data: messageSendResult.parse(sent.ok ? { outcome: 'sent', id: sent.id } : { outcome: 'declined', why: sent.why }) })
export const clip = (text: string): string => (text.length > LIMITS.REASON ? `${text.slice(0, LIMITS.REASON - 1)}…` : text)

/** The session a resolved place is, as a reader. */
export function readerOf(here: Here, token: string): Reader {
  return { module: here.module ?? '', session: sessionIdOf(here.conversation, token), epic: here.epic, kehikko: here.key, parts: here.parts, space: here.space ?? null }
}

/** What `route` answers (`routes.ts`): the person's view of the messages, and their acts on it. */
export const MESSAGE_ROUTES = {
  say: { method: 'POST', path: '/host/messages/say', pageOnly: true },
  messages: { method: 'GET', path: '/host/messages' },
  mute: { method: 'POST', path: '/host/messages/mute', pageOnly: true },
  clear: { method: 'POST', path: '/host/messages/clear', pageOnly: true },
} as const satisfies RouteTable

/** Why a message to a conversation outside Kehikot cannot reach it, or null: one to anybody else always may. */
function unreachableIn(db: Database, to: MessageTo): string | null {
  if (to.module === OUTSIDE.module) return MESSAGE_ROUTE_SAYS.outsideEach
  if (to.session?.module === OUTSIDE.module && !addressHeld(db, to.session.session)) return MESSAGE_ROUTE_SAYS.outsideGone
  return null
}

/**
 * Why a message to `to` cannot be kept in `project`, or null (#555): the rule for a conversation outside
 * Kehikot (`unreachableIn`), then the one address rule (`addressRefused`). An address to one session that no
 * session of the project was heard to have is asked of the modules once (the project's tokens not read
 * lately) before it is refused, so a session that only slept is not refused for it.
 */
export async function refusedIn(deps: MessageDeps, saw: (here: Here | null, token: string) => void, project: Project, to: MessageTo): Promise<string | null> {
  const gone = unreachableIn(deps.db, to)
  if (gone) return gone
  const asked = to.session
  if (!asked || asked.module === OUTSIDE.module) return null
  if (judgeAddress(deps.db, project, to) === null) return null
  const stale = unreadTokens(deps.db, project.uid).filter((one) => one.module === asked.module)
  await Promise.all(stale.map(async ({ token }) => saw((await deps.resolve(token).catch(() => ({ here: null }))).here, token)))
  return judgeAddress(deps.db, project, to)
}

/** The one address rule over what the host heard, with the other projects that have the session named. */
function judgeAddress(db: Database, project: Project, to: MessageTo): string | null {
  const elsewhere = knownElsewhere(db, to.session?.session ?? '', project.uid).flatMap((one) => {
    const there = projectByUid(db, one.projectUid)
    return there ? [{ session: one, project: there.name }] : []
  })
  return addressRefused(to, knownIn(db, project.uid), project, elsewhere)
}

/** Who a conversation's own message is for (`replyAddress`, #665), then whether it may be kept there (`refusedIn`): the address, or why not. */
export async function addressedIn(deps: MessageDeps, saw: (here: Here | null, token: string) => void, project: Project, reader: Reader, asked: { to?: MessageTo; replyTo?: number }): Promise<{ to: MessageTo } | { why: string }> {
  const address = replyAddress(deps.messages, project.id, reader, asked)
  if ('why' in address) return address
  const gone = await refusedIn(deps, saw, project, address.to)
  return gone ? { why: gone } : address
}

/** `refusedIn` for a project named by id; one the host does not hold has only the rule for outside conversations. */
export async function refusedById(deps: MessageDeps, saw: (here: Here | null, token: string) => void, id: number, to: MessageTo): Promise<string | null> {
  const held = projectById(deps.db, id)
  return held ? refusedIn(deps, saw, held, to) : unreachableIn(deps.db, to)
}

/** Who a session reads as in `project`: its place at home; in another project (#556) only its own mail, at no place of it. */
export function readerIn(here: Here, token: string, project: Project): Reader {
  const reader = readerOf(here, token)
  return project.id === here.project.id ? reader : { ...reader, alone: true }
}

/** A conversation outside Kehikot as a reader: its connection's address at the place it named, handed only its own mail. */
export const outsideReader = (here: Here, address: string): Reader => ({ module: OUTSIDE.module, session: address, epic: here.epic, kehikko: here.key, parts: here.parts, space: here.space ?? null, alone: true })

/** The project a call acts in: the one the door named (#556), else the session's own. */
export const projectFor = (here: Here, into: Project | null): Project => into ?? here.project

/** Where a message is from in `project`: the sender's whole place at home, its space at any depth; none in another project (#556). */
export function placeIn(here: Here, project: Project): Pick<Sender, 'epic' | 'parts' | 'kehikko' | 'space'> {
  if (project.id !== here.project.id) return { epic: null, parts: [], kehikko: null, space: null }
  return { epic: here.epic, parts: here.parts, kehikko: here.key, space: here.space ?? null }
}
