import { readWithDelivery, resultWithDelivery } from './deliveryClaims.ts'
import { sendKeyed } from './messageKeys.ts'
import {
  LIMITS, messageNotifyParams, messageNotifySessionParams, messagePostParams, messageSayParams,
  messageReadParams, messageReadResult, messageSendParams, messageSendResult, messageTellParams, type AgentMessage, type MessagePlace, type MessageTo,
} from 'kehikot-module-protocol'
import { TELL_EVERY_MS } from 'kehikot-module-protocol/serve'

import { OUTSIDE, OUTSIDE_BODY } from '../../src/shared/outside.ts'

import type { SessionKey } from './agentMessages.ts'
import { sessionIdOf } from './agentMessages.ts'
import { mineAnswer } from './mineAnswer.ts'
import { whomFor } from './knockWhom.ts'
import { byToken } from './knockNames.ts'
import { peekAnswer } from './peekAnswer.ts'
import { toolsAnswer } from './toolReports.ts'
import { withdrawAnswer } from './withdraw.ts'
import { heard } from './addresses.ts'
import { addressOf, issuerOf, type Here } from './doorPlaces.ts'
import { MessageMutes, MUTED_SAYS } from './messageMutes.ts'
import { replyAddressOf } from './replyAddress.ts'
import { reachOf } from './reach.ts'
import { TRACKER_NEWS_FROM } from '../../src/shared/trackerNews.ts'
import { at } from '../base/routes.ts'
import { projectById, type Project } from '../projects/projects.ts'
import {
  type MessageDeps, ORCHESTRATION_FROM, extrasOf, type MessageAsked, MESSAGE_ROUTE_SAYS,
  SESSIONS_SEEN_MAX, reply, sentSaid, clip, readerOf, MESSAGE_ROUTES, refusedIn, addressedIn,
  refusedById, readerIn, outsideReader, projectFor, placeIn,
} from './messageAddressing.ts'
export { type MessageDeps, ORCHESTRATION_FROM, type MessageAsked, MESSAGE_ROUTE_SAYS, readerOf, MESSAGE_ROUTES } from './messageAddressing.ts'

export function messageDesk(given: MessageDeps) {
  /* A knock names a session also by each token the host holds for it (`knockNames.ts`). */
  const deps: MessageDeps = { ...given, changed: (project, whom, id) => given.changed(project, byToken(given.db, whom), id) }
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
    return sentSaid(sent)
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
    return sentSaid(sent)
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
    return sentSaid(sent)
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
    if (method === 'messages.withdraw') return withdrawAnswer(deps, MESSAGE_ROUTE_SAYS, module, params)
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
      if (sent.ok && !sent.repeated) deps.changed(project.id, whomFor(address.to), sent.id)
      return { ok: true, data: messageSendResult.parse(sent.ok ? { outcome: 'sent', id: sent.id, repeated: sent.repeated } : { outcome: 'declined', why: sent.why }) }
    }
    return readFromModule(deps, sessionFor, module, params, into)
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
      const mine = mineAnswer(messages, deps.ended, project, module, params)
      return mine.ok ? mine : { ok: false, reason: 'failed', error: clip(mine.why) }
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
    return sentSaid(sent)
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
    if (!((await deps.known?.(module)) ?? false)) return declined(MESSAGE_ROUTE_SAYS.module)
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
      return reply({ ok: true, count: messages.count(project), messages: all, delivery: deps.deliveryStatus?.(project, limit === 0), muted: mutes.muted(project) })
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

async function readFromModule(
  deps: MessageDeps,
  find: (module: string, token: string) => Promise<{ here: Here } | MessageAsked>,
  module: string,
  params: unknown,
  into: Project | null,
): Promise<MessageAsked> {
  const { messages } = deps
  const asked = readWithDelivery.safeParse(params ?? {})
  if (!asked.success)
    return {
      ok: false,
      reason: 'failed',
      error: clip(`messages.read: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`),
    }
  const found = await find(module, asked.data.token)
  if (!('here' in found)) return found
  /* In another project the door named (#556): only what was sent to this session there and what it sent, as it stands at no place of it. */
  const project = projectFor(found.here, into)
  const reader = readerIn(found.here, asked.data.token, project)
  const delivery = asked.data.delivery
  if (delivery && (!deps.claims || into || asked.data.unread || asked.data.since !== undefined || asked.data.thread !== undefined))
    return { ok: false, reason: 'failed', error: 'Delivery needs a separate read in this session’s own project.' }
  const read = delivery
    ? deps.claims!.read(project.id, reader, delivery, asked.data.limit)
    : messages.read(project.id, reader, {
        unread: asked.data.unread,
        limit: asked.data.limit,
        ...(asked.data.since !== undefined ? { since: asked.data.since } : {}),
        ...(asked.data.thread !== undefined ? { thread: asked.data.thread } : {}),
      })
  return {
    ok: true,
    data: resultWithDelivery.parse({
      ...read,
      you: { module, session: reader.session, place: { epic: found.here.epic, parts: found.here.parts, kehikko: found.here.key } },
    }),
  }
}
