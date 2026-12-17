import { sendKeyed, type MessageKeys } from './messageKeys.ts'
import {
  LIMITS,
  messageMineParams,
  messageMineResult,
  messageNotifyParams,
  messageNotifySessionParams,
  messagePostParams,
  messageSayParams,
  messageReadParams,
  messageReadResult,
  messageSendParams,
  messageSendResult,
  messageTellParams,
  messageWithdrawParams,
  messageWithdrawResult,
  type AgentMessage,
  type MessagePlace,
  type MessageTo,
} from 'kehikot-module-protocol'
import { TELL_EVERY_MS } from 'kehikot-module-protocol/serve'

import { OUTSIDE, OUTSIDE_BODY, OUTSIDE_LIMIT_SAID } from '../../src/shared/outside.ts'

import type { AgentMessages, Extras, Reader, Sender, SessionKey } from './agentMessages.ts'
import { sessionIdOf } from './agentMessages.ts'
import { whomFor, type Whom } from './knockWhom.ts'
import { byToken } from './knockNames.ts'
import { peekAnswer } from './peekAnswer.ts'
import { toolsAnswer } from './toolReports.ts'
import { withdrawNotices } from './withdraw.ts'
import { addressRefused, heard, knownElsewhere, knownIn, unreadTokens } from './addresses.ts'
import { addressHeld, addressOf, issuerOf, projectByUid, type Here } from './doorPlaces.ts'
import type { Database } from 'bun:sqlite'
import { MessageMutes, MUTED_SAYS } from './messageMutes.ts'
import { replyAddress, replyAddressOf } from './replyAddress.ts'
import { reachOf } from './reach.ts'
import { TRACKER_NEWS_FROM } from '../../src/shared/trackerNews.ts'
import { at, type RouteTable } from '../base/routes.ts'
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
  changed(project: number, whom?: readonly Whom[]): void
  /** Whether a project with this id is held here (2.50.0: a page names one by id). */
  hasProject?(project: number): boolean
  /** Whether a module is registered here (the last sweep's callers). */
  known?(module: string): boolean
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
  /** The question a session waits on the person for, as the Inbox holds it (`decisionAnswers.ts`, #694); null for none. */
  decision?(project: number, session: SessionKey): string | null
}

/** Who the host's own word to one session is from (`hostSay`): Kehikot, under the host's id. */
export const ORCHESTRATION_FROM = { module: 'kehikot.host', name: 'Kehikot' } as const

/** What a message's params carry beside the body (protocol 2.50.0). */
const extrasOf = (data: { kind?: Extras['kind']; choices?: string[]; replyTo?: number; once?: boolean }): Extras => ({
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
const SESSIONS_SEEN_MAX = 2000

const reply = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

const clip = (text: string): string => (text.length > LIMITS.REASON ? `${text.slice(0, LIMITS.REASON - 1)}…` : text)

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
async function refusedIn(deps: MessageDeps, saw: (here: Here | null, token: string) => void, project: Project, to: MessageTo): Promise<string | null> {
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
async function addressedIn(deps: MessageDeps, saw: (here: Here | null, token: string) => void, project: Project, reader: Reader, asked: { to?: MessageTo; replyTo?: number }): Promise<{ to: MessageTo } | { why: string }> {
  const address = replyAddress(deps.messages, project.id, reader, asked)
  if ('why' in address) return address
  const gone = await refusedIn(deps, saw, project, address.to)
  return gone ? { why: gone } : address
}

/** `refusedIn` for a project named by id; one the host does not hold has only the rule for outside conversations. */
async function refusedById(deps: MessageDeps, saw: (here: Here | null, token: string) => void, id: number, to: MessageTo): Promise<string | null> {
  const held = projectById(deps.db, id)
  return held ? refusedIn(deps, saw, held, to) : unreachableIn(deps.db, to)
}

/** Who a session reads as in `project`: its place at home; in another project (#556) only its own mail, at no place of it. */
function readerIn(here: Here, token: string, project: Project): Reader {
  const reader = readerOf(here, token)
  return project.id === here.project.id ? reader : { ...reader, alone: true }
}

/** A conversation outside Kehikot as a reader: its connection's address at the place it named, handed only its own mail. */
const outsideReader = (here: Here, address: string): Reader => ({ module: OUTSIDE.module, session: address, epic: here.epic, kehikko: here.key, parts: here.parts, space: here.space ?? null, alone: true })

/** The project a call acts in: the one the door named (#556), else the session's own. */
const projectFor = (here: Here, into: Project | null): Project => into ?? here.project

/** Where a message is from in `project`: the sender's whole place at home, its space at any depth; none in another project (#556). */
function placeIn(here: Here, project: Project): Pick<Sender, 'epic' | 'parts' | 'kehikko' | 'space'> {
  if (project.id !== here.project.id) return { epic: null, parts: [], kehikko: null, space: null }
  return { epic: here.epic, parts: here.parts, kehikko: here.key, space: here.space ?? null }
}

export function messageDesk(given: MessageDeps) {
  /* A knock names a session also by each token the host holds for it (`knockNames.ts`). */
  const deps: MessageDeps = { ...given, changed: (project, whom) => given.changed(project, byToken(given.db, whom)) }
  const { messages, db } = deps
  const mutes = new MessageMutes(db)
  /** A muted module's own message, declined: nothing kept, nothing woken. */
  const muted = (): { ok: true; data: unknown } => ({ ok: true, data: messageSendResult.parse({ outcome: 'declined', why: MUTED_SAYS }) })

  /**
   * The sessions seen lately, by their own id (protocol 2.81.0): the token each last came with. Filled
   * when a session's place is resolved here — its notes at every prompt, its messages — and only for a
   * session its module's record names (a conversation id, not a digest of the token). In memory: a
   * restarted host learns them again at each session's next prompt.
   */
  const seenSessions = new Map<string, string>()
  function saw(here: Here | null, token: string): void {
    if (!here || here.via !== 'token' || !here.module) return
    const id = sessionIdOf(here.conversation, token)
    /* Every session's address, for the one rule a message is addressed by (`addresses.ts`). */
    heard(db, token, id, here)
    if (!here.conversation) return
    seenSessions.delete(id)
    seenSessions.set(id, token)
    if (seenSessions.size > SESSIONS_SEEN_MAX) seenSessions.delete(seenSessions.keys().next().value as string)
  }

  const refusedTo = (project: Project, to: MessageTo) => refusedIn(deps, saw, project, to)
  /* By the project's id, as the page and the person name it. */
  const refusedAt = (project: number, to: MessageTo) => refusedById(deps, saw, project, to)
  const reach = (project: Project, id: number, sender: SessionKey | null) => reachOf(deps, project, id, sender)

  /** The session behind a token this module issued, or why not. */
  async function sessionFor(module: string, token: string): Promise<{ here: Here } | MessageAsked> {
    const issued = issuerOf(db, token)
    if (!issued) return { ok: false, refused: 'project', error: MESSAGE_ROUTE_SAYS.noSession }
    if (issued.module !== module) return { ok: false, reason: 'failed', error: MESSAGE_ROUTE_SAYS.notYours }
    const { here } = await deps.resolve(token).catch(() => ({ here: null }))
    if (!here || here.via !== 'token') return { ok: false, reason: 'failed', error: MESSAGE_ROUTE_SAYS.noPlace }
    saw(here, token)
    return { here }
  }

  /**
   * `messages.notify` (protocol 2.54.0): a module's own notice to the ONE
   * session whose token came with its request. The token may be any module's:
   * a session hands its token to every door it calls, so a module holds only
   * the tokens of sessions that called it. The notice goes to that session
   * alone, in the token's project, stamped as the asking module's with no
   * session and the asker's place; the module that runs the session delivers
   * it as any message.
   */
  async function notify(module: string, params: unknown): Promise<MessageAsked> {
    const asked = messageNotifyParams.safeParse(params ?? {})
    if (!asked.success) return { ok: false, reason: 'failed', error: clip(`messages.notify: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`) }
    const { token } = asked.data
    if (!issuerOf(db, token)) return { ok: false, refused: 'project', error: MESSAGE_ROUTE_SAYS.noSession }
    const { here } = await deps.resolve(token).catch(() => ({ here: null }))
    if (!here || here.via !== 'token' || !here.module) return { ok: false, reason: 'failed', error: MESSAGE_ROUTE_SAYS.noPlace }
    saw(here, token)
    if (mutes.has(here.project.id, module)) return muted()
    const to = { session: { module: here.module, session: sessionIdOf(here.conversation, token) } }
    /* Its own key (protocol 2.194.0): a notice whose answer was lost, sent again, is the same one. */
    const sent = sendKeyed(deps.keys, here.project.id, `${module}\n→ ${to.session.module}\n${to.session.session}`, asked.data.key, () => messages.send(
      here.project.id,
      { module, session: '', name: deps.nameOf(module) ?? module, ...placeIn(here, here.project) },
      asked.data.body,
      to,
      asked.data.thread ?? null,
      { ...(asked.data.kind !== undefined ? { kind: asked.data.kind } : {}), notice: true },
    ))
    if (sent.ok && !('repeated' in sent)) deps.changed(here.project.id, [to.session])
    return { ok: true, data: messageSendResult.parse(sent.ok ? { outcome: 'sent', id: sent.id } : { outcome: 'declined', why: sent.why }) }
  }

  /** `messages.withdraw` (protocol 2.194.0): the asking module's own notices to the session `token` names, taken back while that session was not handed them (`withdraw.ts`). */
  async function withdraw(module: string, params: unknown): Promise<MessageAsked> {
    const asked = messageWithdrawParams.safeParse(params ?? {})
    if (!asked.success) return { ok: false, reason: 'failed', error: clip(`messages.withdraw: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`) }
    const { token, ids } = asked.data
    if (!issuerOf(db, token)) return { ok: false, refused: 'project', error: MESSAGE_ROUTE_SAYS.noSession }
    const { here } = await deps.resolve(token).catch(() => ({ here: null }))
    if (!here || here.via !== 'token' || !here.module) return { ok: false, reason: 'failed', error: MESSAGE_ROUTE_SAYS.noPlace }
    const { withdrawn, gone } = withdrawNotices(db, here.project.id, module, { module: here.module, session: sessionIdOf(here.conversation, token) }, ids)
    /* Pages read the list again; there is nothing to deliver, so nobody is knocked on. */
    if (gone) deps.changed(here.project.id, [])
    return { ok: true, data: messageWithdrawResult.parse({ withdrawn }) }
  }

  /**
   * `messages.notifySession` (protocol 2.81.0): a module's own notice to ONE
   * session it was never called by, named by the session's own id — a module
   * that watches this computer's processes read it there. The host finds the
   * session among those it has seen lately (`saw`), checks its module's record
   * still names that id, and sends it there as `notify` does: in that session's
   * project, stamped with no session and that session's place, declined while
   * the person muted the module there. A session it does not know is declined,
   * never guessed. Held to `sessions:observe` by `/host/server-ask`; the module
   * asks for `agents:message` too.
   */
  async function notifySession(module: string, params: unknown): Promise<MessageAsked> {
    const asked = messageNotifySessionParams.safeParse(params ?? {})
    if (!asked.success) return { ok: false, reason: 'failed', error: clip(`messages.notifySession: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`) }
    const declined = (why: string): MessageAsked => ({ ok: true, data: messageSendResult.parse({ outcome: 'declined', why }) })
    if (!(deps.may?.(module, 'agents:message') ?? false)) return declined(MESSAGE_ROUTE_SAYS.notAsked('agents:message'))
    const id = asked.data.session
    const token = seenSessions.get(id)
    if (!token) return declined(MESSAGE_ROUTE_SAYS.unknownSession)
    const { here } = await deps.resolve(token).catch(() => ({ here: null }))
    if (!here || here.via !== 'token' || !here.module || !here.conversation || sessionIdOf(here.conversation, token) !== id) {
      seenSessions.delete(id)
      return declined(MESSAGE_ROUTE_SAYS.unknownSession)
    }
    if (mutes.has(here.project.id, module)) return muted()
    const sent = messages.send(
      here.project.id,
      { module, session: '', name: deps.nameOf(module) ?? module, ...placeIn(here, here.project) },
      asked.data.body,
      { session: { module: here.module, session: id } },
      asked.data.thread ?? null,
      { ...(asked.data.kind !== undefined ? { kind: asked.data.kind } : {}), notice: true, observed: true },
    )
    if (sent.ok) deps.changed(here.project.id, [{ module: here.module, session: id }])
    return { ok: true, data: messageSendResult.parse(sent.ok ? { outcome: 'sent', id: sent.id } : { outcome: 'declined', why: sent.why }) }
  }

  /** One wake per project and module at the minute's end, so the sessions read again and are handed what was held. */
  const wakes = new Set<string>()
  function wakeWhenDue(project: number, module: string): void {
    const key = `${project}\n${module}`
    if (wakes.has(key)) return
    wakes.add(key)
    const timer = (deps.setTimer ?? ((run, ms) => setTimeout(run, ms)))(() => {
      wakes.delete(key)
      deps.changed(project)
    }, TELL_EVERY_MS + 1_000)
    ;(timer as { unref?: () => void } | null)?.unref?.()
  }

  /**
   * `messages.tell` (protocol 2.75.0): a module's own news to every session at
   * a place in the project its question named (`root`, found by
   * `/host/server-ask`). Kept once; each session is handed its copy when it
   * reads, at most one from this module a minute, the rest merged.
   */
  function tell(module: string, params: unknown, root: string | null): MessageAsked {
    const asked = messageTellParams.safeParse(params ?? {})
    if (!asked.success) return { ok: false, reason: 'failed', error: clip(`messages.tell: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`) }
    const project = root === null ? null : (deps.projectIdAt?.(root) ?? null)
    if (project === null) return { ok: false, refused: 'project', error: MESSAGE_ROUTE_SAYS.noProject }
    if (mutes.has(project, module)) return muted()
    const sent = messages.tell(project, { module, name: deps.nameOf(module) ?? module }, asked.data.to.place, asked.data.body, {
      ...(asked.data.kind !== undefined ? { kind: asked.data.kind } : {}),
      ...(asked.data.thread !== undefined ? { thread: asked.data.thread } : {}),
    })
    if (sent.ok) {
      deps.changed(project)
      wakeWhenDue(project, module)
    }
    return { ok: true, data: messageSendResult.parse(sent.ok ? { outcome: 'sent', id: sent.id } : { outcome: 'declined', why: sent.why }) }
  }

  /**
   * Tracker news to agents (`src/shared/trackerNews.ts`): the host's OWN news to
   * every session at a place, through the same record and bounds as
   * `messages.tell` — one copy a minute per session, the rest merged, the
   * hourly cap, the wake — stamped `TRACKER_NEWS_FROM`. Muted with the
   * "Messages to agents" switch under that id: then nothing is kept or woken.
   */
  const hostTell = (project: number, place: MessagePlace, body: string, from: { module: string; name: string } = TRACKER_NEWS_FROM, session?: { module: string; session: string }): HostTold =>
    mutes.has(project, from.module) ? { ok: false, why: MUTED_SAYS } : toldByHost(deps, wakeWhenDue, project, place, body, from, session)

  /** `messages.send`, `messages.read`, `messages.notify` or `messages.tell`, from a module's server whose pass and grant were held already. */
  async function serverAnswer(module: string, method: string, params: unknown, root: string | null = null, into: Project | null = null): Promise<MessageAsked> {
    if (method === 'messages.notify') return notify(module, params)
    if (method === 'messages.withdraw') return withdraw(module, params)
    if (method === 'messages.notifySession') return notifySession(module, params)
    if (method === 'messages.tell') return tell(module, params, root)
    if (method === 'sessions.tools') return toolsAnswer(deps.db, module, params)
    if (method === 'messages.peek') return peekAnswer((token, limit) => serverAnswer(module, 'messages.read', { token, limit }, root, into), params)
    if (method === 'messages.send') {
      const asked = messageSendParams.safeParse(params ?? {})
      if (!asked.success) return { ok: false, reason: 'failed', error: clip(`messages.send: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`) }
      const found = await sessionFor(module, asked.data.token)
      if (!('here' in found)) return found
      const { here } = found
      /* Into another project the door named (#556): sent from no place of it. */
      const project = projectFor(here, into)
      const address = await addressedIn(deps, saw, project, readerIn(here, asked.data.token, project), asked.data)
      if ('why' in address) return { ok: true, data: messageSendResult.parse({ outcome: 'declined', why: address.why }) }
      /* Its own key (protocol 2.174.0, #795): sent already with it from this session, said and not sent again. */
      const sender = `${module}\n${sessionIdOf(here.conversation, asked.data.token)}`
      const sent = sendKeyed(deps.keys, project.id, sender, asked.data.key, () => messages.send(
        project.id,
        {
          module,
          session: sessionIdOf(here.conversation, asked.data.token),
          name: deps.nameOf(module) ?? module,
          ...placeIn(here, project),
        },
        asked.data.body,
        address.to,
        asked.data.thread ?? null,
        extrasOf(asked.data),
      ))
      if (sent.ok) deps.changed(project.id, whomFor(address.to))
      return { ok: true, data: messageSendResult.parse(sent.ok ? { outcome: 'sent', id: sent.id, repeated: sent.repeated } : { outcome: 'declined', why: sent.why }) }
    }
    const asked = messageReadParams.safeParse(params ?? {})
    if (!asked.success) return { ok: false, reason: 'failed', error: clip(`messages.read: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`) }
    const found = await sessionFor(module, asked.data.token)
    if (!('here' in found)) return found
    /* In another project the door named (#556): only what was sent to this session there and what it sent, as it stands at no place of it. */
    const project = projectFor(found.here, into)
    const reader = readerIn(found.here, asked.data.token, project)
    const read = messages.read(project.id, reader, {
      unread: asked.data.unread,
      limit: asked.data.limit,
      ...(asked.data.since !== undefined ? { since: asked.data.since } : {}),
      ...(asked.data.thread !== undefined ? { thread: asked.data.thread } : {}),
    })
    return {
      ok: true,
      data: messageReadResult.parse({
        ...read,
        you: { module, session: reader.session, place: { epic: found.here.epic, parts: found.here.parts, kehikko: found.here.key } },
      }),
    }
  }

  /**
   * A conversation with no token that named its place (`Here.named`), on the host's own door (#469). The
   * sender is the connection: the host's id for such conversations, the connection's address, the place it
   * named. The params are the message's own fields; nothing in them says who sends.
   */
  const outside = {
    /** The connection's address, or null when this conversation may not message as one outside Kehikot. */
    address: (here: Here | null | undefined, session: unknown): string | null => (here?.via === 'session' && here.named === true ? addressOf(db, session) : null),

    async send(here: Here, session: string, params: Record<string, unknown>, into: Project | null = null): Promise<MessageAsked> {
      const project = projectFor(here, into)
      const address = outside.address(here, session)
      if (!address) return { ok: false, reason: 'failed', error: MESSAGE_ROUTE_SAYS.noPlace }
      /* The fields of a message to somebody (`messages.say`'s, no token); `to` left out is said by `replyAddress`, as for a session (#665). */
      const to = replyAddressOf(messages, project.id, outsideReader(here, address), params)
      const declined = (why: string): MessageAsked => ({ ok: true, data: messageSendResult.parse({ outcome: 'declined', why }) })
      if ('why' in to) return declined(to.why)
      const asked = messageSayParams.safeParse({ ...params, to: to.to })
      if (!asked.success) return { ok: false, reason: 'failed', error: clip(`send_message: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`) }
      if (asked.data.body.length > OUTSIDE_BODY) return declined(MESSAGE_ROUTE_SAYS.outsideLong)
      const gone = await refusedTo(project, asked.data.to)
      if (gone) return declined(gone)
      const sent = messages.send(
        project.id,
        { module: OUTSIDE.module, session: address, name: OUTSIDE.name, ...placeIn(here, project) },
        asked.data.body,
        asked.data.to,
        asked.data.thread ?? null,
        extrasOf(asked.data),
      )
      if (sent.ok) deps.changed(project.id, whomFor(asked.data.to))
      return sent.ok ? { ok: true, data: messageSendResult.parse({ outcome: 'sent', id: sent.id }) } : declined(sent.why)
    },

    /** Its own mail in the project it stands in, and in which other projects some waits for it: where its place was before. */
    read(here: Here, session: string, params: Record<string, unknown>, into: Project | null = null): { asked: MessageAsked; elsewhere: { project: string; unread: number }[] } {
      const project = projectFor(here, into)
      const address = outside.address(here, session)
      const failed = (error: string) => ({ asked: { ok: false as const, reason: 'failed' as const, error }, elsewhere: [] })
      if (!address) return failed(MESSAGE_ROUTE_SAYS.noPlace)
      const asked = messageReadParams.omit({ token: true }).safeParse(params)
      if (!asked.success) return failed(clip(`read_messages: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`))
      const reader = outsideReader(here, address)
      const read = messages.read(project.id, reader, {
        unread: asked.data.unread,
        limit: asked.data.limit,
        ...(asked.data.since !== undefined ? { since: asked.data.since } : {}),
        ...(asked.data.thread !== undefined ? { thread: asked.data.thread } : {}),
      })
      return {
        asked: { ok: true, data: messageReadResult.parse({ ...read, you: { module: OUTSIDE.module, session: address, place: { epic: here.epic, parts: here.parts, kehikko: here.key } } }) },
        elsewhere: messages.waitingElsewhere(project.id, reader).flatMap((one) => {
          const project = projectById(db, one.project)
          return project ? [{ project: project.name, unread: one.unread }] : []
        }),
      }
    },
  }

  /**
   * The unread messages for a session's notes, counted delivered (`POST /host/place`
   * with `messages: true`). Empty, not absent, when there are none or no record:
   * present says this host keeps messages.
   */
  function forNotes(here: Here | null, token: string): { messages: AgentMessage[]; messagesMore: number } {
    if (!here || here.via !== 'token' || !here.module) return { messages: [], messagesMore: 0 }
    saw(here, token)
    const out = messages.deliver(here.project.id, readerOf(here, token))
    return { messages: out.messages, messagesMore: out.more }
  }

  /**
   * `messages.mine` and `messages.post` from a module's PAGE (protocol 2.50.0),
   * through `/host/call`, after the module is known and its grant held there:
   * in the project the page stands in (`project`, an id), the module's own
   * mail and a message in its own name — no session's, never the person's.
   */
  async function pageAnswer(module: string, method: 'messages.mine' | 'messages.post', params: unknown, project: number | null): Promise<{ ok: true; data: unknown } | { ok: false; reason: 'failed'; error: string }> {
    if (project === null || !(deps.hasProject?.(project) ?? true)) {
      if (method === 'messages.post') return { ok: true, data: messageSendResult.parse({ outcome: 'declined', why: MESSAGE_ROUTE_SAYS.noProject }) }
      return { ok: false, reason: 'failed', error: MESSAGE_ROUTE_SAYS.noProject }
    }
    if (method === 'messages.mine') {
      const asked = messageMineParams.safeParse(params ?? {})
      if (!asked.success) return { ok: false, reason: 'failed', error: clip(`messages.mine: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`) }
      const read = messages.mine(project, module, { limit: asked.data.limit, ...(asked.data.since !== undefined ? { since: asked.data.since } : {}) })
      return { ok: true, data: messageMineResult.parse(read) }
    }
    const asked = messagePostParams.safeParse(params ?? {})
    if (!asked.success) return { ok: false, reason: 'failed', error: clip(`messages.post: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`) }
    if (mutes.has(project, module)) return muted()
    const gone = await refusedAt(project, asked.data.to)
    if (gone) return { ok: true, data: messageSendResult.parse({ outcome: 'declined', why: gone }) }
    const sent = messages.send(
      project,
      { module, session: '', name: deps.nameOf(module) ?? module, epic: null, parts: [], kehikko: null },
      asked.data.body,
      asked.data.to,
      asked.data.thread ?? null,
      extrasOf(asked.data),
    )
    /* Knocks only the sessions it may wake (`whomFor`). */
    if (sent.ok) deps.changed(project, whomFor(asked.data.to))
    return { ok: true, data: messageSendResult.parse(sent.ok ? { outcome: 'sent', id: sent.id } : { outcome: 'declined', why: sent.why }) }
  }

  /**
   * The PERSON's message (protocol 2.50.0, `messages.say`): `POST
   * /host/messages/say`, in `PAGE_ONLY`, so only this host's own page reaches
   * it — and the page sends it only for a request that came during the
   * person's fresh press in the module's frame (`host/ask.ts`). Here: the page
   * says so (`pressed`), the module is registered and its manifest asks for
   * `messages:as-person`, and the person allowed it in this host's own
   * settings form (`granted`). Then it is stamped `person: true`, with no
   * session. Every refusal is `declined`, with why.
   */
  async function say(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as {
      module?: unknown
      project?: unknown
      pressed?: unknown
      place?: { epic?: unknown; parts?: unknown; kehikko?: unknown } | null
      params?: unknown
    } | null
    const declined = (why: string): Response => reply({ ok: true, data: messageSendResult.parse({ outcome: 'declined', why }) })
    if (!body || typeof body.module !== 'string' || body.module.length > 64) return reply({ ok: false, error: 'A message names a module.' }, 400)
    const module = body.module
    const project = typeof body.project === 'number' && Number.isInteger(body.project) && body.project > 0 ? body.project : null
    if (project === null || !(deps.hasProject?.(project) ?? true)) return declined(MESSAGE_ROUTE_SAYS.noProject)
    if (!(deps.known?.(module) ?? false)) return declined(MESSAGE_ROUTE_SAYS.module)
    if (!(deps.may?.(module, 'messages:as-person') ?? false)) return declined(MESSAGE_ROUTE_SAYS.notAsked('messages:as-person'))
    if (body.pressed !== true) return declined(MESSAGE_ROUTE_SAYS.noPress)
    if (!(deps.granted?.(module) ?? false)) return declined(MESSAGE_ROUTE_SAYS.notAllowed)
    const asked = messageSayParams.safeParse(body.params ?? {})
    if (!asked.success) return reply({ ok: false, reason: 'failed', error: clip(`messages.say: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`) })
    const gone = await refusedAt(project, asked.data.to)
    if (gone) return declined(gone)
    const place = body.place ?? null
    const slug = (one: unknown): string | null => (typeof one === 'string' && /^[a-z0-9-]{1,80}$/.test(one) ? one : null)
    const sent = messages.send(
      project,
      {
        module,
        session: '',
        name: deps.nameOf(module) ?? module,
        epic: slug(place?.epic),
        parts: Array.isArray(place?.parts) ? place.parts.flatMap((one) => slug(one) ?? []) : [],
        kehikko: typeof place?.kehikko === 'string' && /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/.test(place.kehikko) ? place.kehikko : null,
        person: true,
      },
      asked.data.body,
      asked.data.to,
      asked.data.thread ?? null,
      extrasOf(asked.data),
    )
    if (sent.ok) deps.changed(project)
    return reply({ ok: true, data: messageSendResult.parse(sent.ok ? { outcome: 'sent', id: sent.id } : { outcome: 'declined', why: sent.why }) })
  }

  async function route(request: Request, url: URL): Promise<Response | null> {
    if (at(MESSAGE_ROUTES.say, request, url)) return say(request)
    if (at(MESSAGE_ROUTES.messages, request, url)) {
      const project = Number(url.searchParams.get('project'))
      if (!Number.isInteger(project) || project <= 0) return reply({ ok: false, error: 'project is a project’s number.' }, 400)
      const limit = Number(url.searchParams.get('limit') ?? LIMITS.MESSAGES_KEPT)
      const all = Number.isInteger(limit) && limit >= 0 ? messages.all(project, limit) : messages.all(project)
      return reply({ ok: true, count: messages.count(project), messages: all, muted: mutes.muted(project) })
    }
    /* The person's "Messages to agents" switch, one module in one project. `PAGE_ONLY`. */
    if (at(MESSAGE_ROUTES.mute, request, url)) {
      const body = (await request.json().catch(() => null)) as { project?: unknown; module?: unknown; muted?: unknown } | null
      const project = body?.project
      if (typeof project !== 'number' || !Number.isInteger(project) || project <= 0 || !(deps.hasProject?.(project) ?? true)) {
        return reply({ ok: false, error: 'project is a project’s number this host holds.' }, 400)
      }
      const module = typeof body?.module === 'string' && body.module.length > 0 && body.module.length <= 64 ? body.module : null
      if (module === null) return reply({ ok: false, error: 'A mute names the module.' }, 400)
      if (typeof body?.muted !== 'boolean') return reply({ ok: false, error: 'muted is true (take none of its messages) or false (take them again).' }, 400)
      const out = mutes.set(project, module, body.muted)
      /* Nothing new to deliver: pages read again, no module is knocked on. */
      if (out.changed) deps.changed(project, [])
      return reply({ ok: true, changed: out.changed, muted: mutes.muted(project) })
    }
    if (at(MESSAGE_ROUTES.clear, request, url)) {
      const body = (await request.json().catch(() => null)) as { project?: unknown } | null
      const project = body?.project
      if (typeof project !== 'number' || !Number.isInteger(project) || project <= 0) return reply({ ok: false, error: 'project is a project’s number.' }, 400)
      const cleared = messages.clear(project)
      deps.changed(project, [])
      return reply({ ok: true, cleared })
    }
    return null
  }

  return { serverAnswer, outside, forNotes, route, pageAnswer, mutes, hostTell, reach, hostNote: (project: number, to: { module: string; session: string }, body: string) => hostNote(deps, wakeWhenDue, project, to, body), hostSay: (project: number, to: { module: string; session: string }, body: string) => hostSay(deps, project, to, body) }
}

/**
 * The host's own word to ONE session (a parent space's wake, the spaces' notes): kept
 * as a report to that session alone, stamped `ORCHESTRATION_FROM` with no session and no place, and then the
 * delivering modules are knocked on (`changed`), so its module types it in or resumes it. The body is built by the
 * caller from structured facts only (`parentDigest`). Bounded as a module's notices are, per receiving session.
 */
function hostSay(deps: Pick<MessageDeps, 'messages' | 'changed'>, project: number, to: { module: string; session: string }, body: string): { ok: true; id: number } | { ok: false; why: string } {
  const sent = deps.messages.send(project, { ...ORCHESTRATION_FROM, session: '', epic: null, parts: [], kehikko: null }, body, { session: { module: to.module, session: to.session } }, null, { kind: 'report', notice: true })
  if (sent.ok) deps.changed(project, [to])
  return sent
}

type HostTold = { ok: true; id: number } | { ok: false; why: string }

/** What the host says itself, kept once and folded by the minute: to a place, or to one `session` there, and then only it is knocked for. */
function toldByHost(
  deps: Pick<MessageDeps, 'messages' | 'changed'>,
  wakeWhenDue: (project: number, from: string) => void,
  project: number,
  place: MessagePlace,
  body: string,
  from: { module: string; name: string },
  session?: { module: string; session: string },
): HostTold {
  const sent = deps.messages.tell(project, { ...from }, place, body, { kind: 'report', ...(session ? { session: { module: session.module, session: session.session } } : {}) })
  if (!sent.ok) return sent
  deps.changed(project, session ? [session] : undefined)
  wakeWhenDue(project, from.module)
  return sent
}

/**
 * The host's own note to ONE session that may come in a burst (the spaces' notes of a reorganization, `reorganize.ts`):
 * through the same record and fold as `messages.tell` — one copy a minute per session, the rest merged and the same
 * line said once — stamped `ORCHESTRATION_FROM`. No timer of its own: the minute's wake (`wakeWhenDue`).
 */
const hostNote = (deps: Pick<MessageDeps, 'messages' | 'changed'>, wakeWhenDue: (project: number, from: string) => void, project: number, to: { module: string; session: string }, body: string): HostTold =>
  toldByHost(deps, wakeWhenDue, project, {}, body, ORCHESTRATION_FROM, to)
