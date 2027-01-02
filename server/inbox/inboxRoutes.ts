import { trackerDecisionAnswer } from './trackerDecisions.ts'
import { dismissFromPage } from './dismissal.ts'
import { z } from 'zod'
import { LIMITS, INBOX_VIA, inboxSayParams, placeIsRoot, spaceRefSchema, type AgentSessionRef, type ActivityItem, type InboxEvent } from 'kehikot-module-protocol'

import type { AgentMessages } from '../messages/agentMessages.ts'
import type { Narrowing, Inbox } from './inbox.ts'
import { answerFor, isAskable, type Entry, type Present, type Scope } from '../../src/shared/inbox.ts'
import { isPermissionPrompt } from '../../src/shared/conversationPrompt.ts'
import { HOST_ID } from '../projects/kehikot.ts'
import { isMovedQuestion, isHostEntry, isHostQuestion, isReservedId, reservedSaid } from '../../src/shared/hostIds.ts'
import { itemsIn } from './inbox.ts'
import { addressItem, writeTargets } from './writeTo.ts'
import { answeredAfter } from './wentOn.ts'
import type { NoticeLink } from '../../src/shared/trackerNotices.ts'
import type { RouteTable } from '../base/routes.ts'

/**
 * The Inbox's routes: what the page says its modules are doing, and what the
 * person did with it. The record itself is `server/inbox/inbox.ts`.
 *
 *  - `GET  /host/inbox?project=N` — the open entries and a revision.
 *  - `GET  /host/inbox/log?project=N&scope=&epic=&kehikko=&offset=&limit=` — Earlier, a page of it.
 *  - `GET  /host/inbox/link?project=N&module=M&id=I` — where one of the host's own items points
 *    (a tracker notice's ref, forge, project path, number and page: `linkOf`), or `link: null`.
 *  - `POST /host/inbox/report` — one module's whole list, or that its new
 *    page did not say it again (`unreported: true`), or that it was taken off
 *    every kehikko of the project (`unplaced: true`, held to what the project
 *    has). `silent: true`, which a page loaded before protocol 2.113.0 sends of
 *    a module that stopped answering, closes nothing.
 *
 * Every read and report first retires what nothing will report again: the
 * entries of a module that is not installed, a kehikko or an epic that is gone
 * (`present`, `Inbox.retire`).
 *  - `POST /host/inbox/notice` — one legacy `kehikot.notifications@1` line (`events.emit`).
 *  - `POST /host/inbox/act` — see, dismiss, undismiss (the Undo of a dismissal), forget, and `took` (an agent's offer the person went to,
 *    closed as taken): the person's.
 *  - `POST /host/inbox/migrate` — what the page kept in its own storage, once.
 *  - `POST /host/inbox/use` — `{ module, use }`: the person's "Use inbox" switch for one module,
 *    machine-wide (`Inbox.use`). Every project's record is said to have changed.
 *  - `POST /host/inbox/answer` — `{ project, module, item, answer?, choice?, entered?, pressed: true }`: the
 *    person's answer to an entry's question (protocol 2.55.0), sent to the session the question
 *    names as the PERSON's message, by `INBOX_VIA`, and the entry marked answered (`answer` below).
 *
 * The six POSTs are the page's alone (`PAGE_ONLY` in `guard.ts`): a module's
 * frame is another origin, and an agent has no tool that sees or dismisses.
 * What a page posts is a browser's word and is held to the protocol's own
 * schema before anything is kept.
 */

const BODY_MAX = 1024 * 1024
const NAME_MAX = 120
const LOG_PAGE_MAX = 100

export interface InboxDeps {
  inbox: Inbox
  /** The folder of a project, or null when there is no such project. */
  pathOf(project: number): string | null | undefined
  /** What is still there for a project — installed modules, its kehikot, its epics — or null when not known. */
  present?(project: number): Present | null
  /**
   * The Inbox events a module's manifest declares (protocol 2.31.0), from the
   * last sighting of it: what an item's `event` is held to. None known, none
   * held: the item is an ordinary item of its state.
   */
  eventsOf?(module: string): readonly InboxEvent[] | undefined
  /**
   * Whether a module's manifest, as last seen, declares `messages:as-person`: a module that relays
   * other sessions' questions, whose item may name another module's session (`heldQuestion`).
   */
  relays?(module: string): boolean
  known(project: number): readonly AgentSessionRef[]
  messages?: Pick<AgentMessages, 'send'>
  messagesChanged?(project: number, to: { module: string; session: string }): void
  /** Say that a project's inbox is not what the pages last read. */
  changed(project: number, rev: number): void
  /** A module reported its items (not a silent report): what it says of its conversations may have moved (`FactsCache.reported`). */
  reported?(module: string, items: readonly ActivityItem[]): void
  /** Where one of the host's own items points (a tracker notice's `NoticeLink`), or null. */
  linkOf?(project: number, module: string, id: string): NoticeLink | null
  /**
   * The answer to a question of the host's own (`isHostQuestion`: the host wrote it, and it is in the
   * exact table): the host acts on it itself rather than sending it to a session — the retired modules'
   * "Uninstall them?" (`retired.ts`). Asked of no other item. Null when there is nobody to act on it.
   */
  hostAnswer?(project: number, entry: Entry, text: string): Promise<{ ok: true; said: string } | { ok: false; why: string }> | null
}

export const ANSWER_SAYS = {
  noPress: 'An answer from the Inbox goes only on the person’s own press in this page, and none came with it. Nothing was sent.',
  noItem: 'That names no open item of this module in this project.',
  noHost: 'That is not a question Kehikot answers here. Nothing was sent.',
  noMessages: 'No conversation is available for this reply.',
  askedAgain: 'This was asked again since you saw it. Nothing was done: look at it again and answer that.',
} as const

const reply = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })

/** Whether a report or a notice may come from a module: the host's own lists are said in this process, never over a route (`Inbox.report`). */
const mayReport = (module: string | null): module is string => module !== null && !isReservedId(module)
const notReported = (what: string, module: string | null): Response =>
  module === null ? reply({ ok: false, why: `${what} names the module.` }, 400) : reply({ ok: false, why: reservedSaid(module) }, 403)

function inboxSender(entry?: Entry) {
  return { module: HOST_ID, name: INBOX_VIA, person: true, session: '', epic: entry?.place?.epic || null,
    parts: entry?.place?.parts ?? [], space: entry?.place?.space, kehikko: entry?.place?.kehikko ?? null }
}

/** The host's own act on an answer to its own question (`isHostQuestion`), or why not. Nothing is ever sent to a session. */
function hostActs(deps: InboxDeps, project: number, entry: Entry, text: string, seen: unknown): Promise<{ ok: true; said: string } | { ok: false; why: string }> {
  /* Asked again since the person saw it (a proposal added to, #746): their press was on something else. */
  if (typeof seen === 'number' && seen !== entry.entered) return Promise.resolve({ ok: false as const, why: ANSWER_SAYS.askedAgain })
  if (entry.module === 'kehikko.decisions' && seen !== entry.entered) return Promise.resolve({ ok: false as const, why: ANSWER_SAYS.askedAgain })
  const acted = isHostQuestion(entry, 'answer') ? deps.hostAnswer?.(project, entry, text) : null
  return acted ?? Promise.resolve({ ok: false as const, why: ANSWER_SAYS.noHost })
}

const projectIn = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null

const keysSchema = z
  .array(z.object({ module: z.string().min(1).max(64), id: z.string().min(1).max(128) }))
  .max(512)
/** What Go to it captured at the press: each entry and the `entered` it had then (protocol 2.120.0). */
const wentSchema = z
  .array(z.object({ module: z.string().min(1).max(64), id: z.string().min(1).max(128), entered: z.number().int().min(0) }))
  .min(1)
  .max(512)

const dismissSchema = z.array(wentSchema.element.extend({ state: z.string(), session: z.string().nullable() })).max(512)

const lineSchema = z.object({
  epic: z.string().max(200).default(''),
  message: z.string().min(1).max(2000),
  level: z.string().max(32).default('info'),
  refs: z.array(z.string().max(120)).max(16).default([]),
  place: z
    .object({
      epic: z.string().max(200).optional(),
      parts: z.array(z.string().max(128)).max(16).optional(),
      kehikko: z.string().max(200).optional(),
    })
    .optional(),
})

/**
 * The narrowing a request names: `scope=here` with the space open, as its path of ids (`a/b`, `''` for Root); a
 * space that is not a path of ids, or none, is not known. Protocol 2.137.0: here is that space and every space under it.
 */
function narrowingIn(scope: unknown, space: unknown): Narrowing | null {
  if (scope !== 'here') return null
  const ids = typeof space === 'string' && space.length <= 4096 ? space.split('/').filter(Boolean) : Array.isArray(space) ? space : null
  const parsed = ids === null ? null : spaceRefSchema.safeParse(ids)
  return { scope: 'here' as Scope, at: { space: parsed?.success ? parsed.data : null } }
}

function actReply(deps: InboxDeps, project: number, body: Record<string, unknown>): Response {
  const { inbox } = deps
  const changed = pageAct(deps, project, body)
  if (typeof changed === 'string') return reply({ ok: false, why: changed }, 400)
  if (changed) deps.changed(project, inbox.rev(project))
  return listedReply(deps, project, { ok: true, changed, ...inbox.snapshot(project) })
}

function pageAct(deps: InboxDeps, project: number, body: Record<string, unknown>): number | string {
  if (body.do === 'dismiss') {
    const keys = dismissSchema.safeParse(body.keys)
    return keys.success ? dismissFromPage(deps, project, keys.data) : 'Dismiss needs the items as shown.'
  }
  if (body.do === 'went') {
    const keys = wentSchema.safeParse(body.keys)
    return keys.success ? deps.inbox.went(project, keys.data).changed : 'went names the items it went to: keys of { module, id, entered }.'
  }
  const keys = body.keys === undefined ? null : keysSchema.safeParse(body.keys)
  if (keys && !keys.success) return 'keys is a list of { module, id }.'
  return acted(deps.inbox, project, body.do, keys ? keys.data : null, narrowingIn(body.scope, body.space))
}

/** The person's acts on named items, and what each is said to name. */
const NAMED_ACTS = {
  seen: { what: 'items', run: (inbox: Inbox, project: number, keys: Keys) => inbox.see(project, keys).changed },
  undismiss: { what: 'items', run: (inbox: Inbox, project: number, keys: Keys) => inbox.undismiss(project, keys).changed },
  took: { what: 'offers', run: (inbox: Inbox, project: number, keys: Keys) => inbox.took(project, keys).changed },
}
type Keys = readonly { module: string; id: string }[]

/** The person's act, done: how many changed, or why it is refused. */
function acted(inbox: Inbox, project: number, act: unknown, keys: Keys | null, narrowing: Narrowing | null): number | string {
  if (act === 'seen-all') return inbox.seeAll(project, narrowing).changed
  if (act === 'forget') return inbox.forget(project, keys, narrowing).forgotten
  if (typeof act !== 'string' || !Object.hasOwn(NAMED_ACTS, act)) return 'do is one of seen, dismiss, undismiss, seen-all, forget, took, went.'
  const one = NAMED_ACTS[act as keyof typeof NAMED_ACTS]
  return keys ? one.run(inbox, project, keys) : `${act} names the ${one.what}: keys.`
}

/**
 * What this desk answers (`routes.ts`). A GET under `/host/inbox` is read for a project first, as it
 * always was. The POSTs are the page's alone; every other `/host/inbox/…` POST is another desk's,
 * and its body is left unread.
 */
export const INBOX_ROUTES = {
  inbox: { method: 'GET', path: '/host/inbox' },
  log: { method: 'GET', path: '/host/inbox/log' },
  link: { method: 'GET', path: '/host/inbox/link' },
  use: { method: 'POST', path: '/host/inbox/use', pageOnly: true },
  report: { method: 'POST', path: '/host/inbox/report', pageOnly: true },
  notice: { method: 'POST', path: '/host/inbox/notice', pageOnly: true },
  act: { method: 'POST', path: '/host/inbox/act', pageOnly: true },
  say: { method: 'POST', path: '/host/inbox/say', pageOnly: true },
  answer: { method: 'POST', path: '/host/inbox/answer', pageOnly: true },
  migrate: { method: 'POST', path: '/host/inbox/migrate', pageOnly: true },
} as const satisfies RouteTable
export const INBOX_POSTS = Object.values(INBOX_ROUTES)
  .filter((one) => one.method === 'POST')
  .map((one) => one.path)

/**
 * The line logged for a module's report whose items do not say a place that resolves (#561): each item whose
 * place the project does not have (held without it), and each that needs the person and says no place at
 * all. Null when every item is placed. Text for the log only.
 */
export function missingPlaceLine(module: string, items: readonly ActivityItem[], unplaced: readonly string[]): string | null {
  const lost = new Set(unplaced)
  const none = items.filter((one) => one.state === 'attention' && one.place?.epic === undefined && !placeIsRoot(one.place) && !lost.has(one.id)).map((one) => one.id)
  if (lost.size === 0 && none.length === 0) return null
  const said = [
    lost.size ? `a place this project does not have: ${[...lost].join(', ')}` : '',
    none.length ? `no space, needing the person: ${none.join(', ')}` : '',
  ].filter(Boolean)
  return `kehikko: ${module} reported items missing their place (${said.join('; ')}). Their place is unknown, and Go to it takes the person nowhere.`
}

/** Attach addresses only to the current list delivered to the host page. No history or stored changes. */
function listedReply(deps: InboxDeps, project: number, body: { open: Entry[]; [key: string]: unknown }): Response {
  if (!body.open.length) return reply(body)
  const known = writeTargets(deps.known(project))
  return reply({ ...body, open: body.open.map((entry) => addressItem(entry, known, deps.relays)) })
}

function writeMessage(deps: InboxDeps, project: number, body: Record<string, unknown>): Response {
  if (body.pressed !== true) return reply({ ok: false, why: ANSWER_SAYS.noPress }, 403)
  const ask = inboxSayParams.safeParse(body)
  if (!ask.success || isReservedId(ask.data.to.module)) return reply({ ok: false, why: 'Choose a session and write a message.' }, 400)
  if (!deps.messages) return reply({ ok: false, why: ANSWER_SAYS.noMessages }, 503)
  if (!writeTargets(deps.known(project))(ask.data.to)) return reply({ ok: false, why: 'That conversation is not known in this project. Nothing was sent.' }, 409)
  const sent = deps.messages.send(project, inboxSender(), ask.data.body, { session: ask.data.to }, null)
  if (!sent.ok) return reply(sent, 429)
  deps.messagesChanged?.(project, ask.data.to)
  return reply(sent)
}

async function answerQuestion(deps: InboxDeps, project: number, module: string | null, body: Record<string, unknown>): Promise<Response> {
  const { inbox } = deps
  if (body.pressed !== true) return reply({ ok: false, why: ANSWER_SAYS.noPress }, 403)
  if (module === null) return reply({ ok: false, why: 'An answer names the module.' }, 400)
  const id = typeof body.item === 'string' && body.item.length > 0 && body.item.length <= 128 ? body.item : null
  if (id === null) return reply({ ok: false, why: 'An answer names the item.' }, 400)
  const entry = inbox.entry(project, module, id)
  if (!entry || entry.closed !== null) return reply({ ok: false, why: ANSWER_SAYS.noItem }, 404)
  const said = answerFor(entry, { answer: body.answer, choice: body.choice })
  if (!said.ok) return reply({ ok: false, why: said.why }, 409)
  if (!isHostEntry(entry) || isMovedQuestion(entry)) {
    const question = entry.question
    if (!isAskable(entry) || isPermissionPrompt(entry) || !question?.to || !deps.messages || isReservedId(question.to.module) ||
        (!isMovedQuestion(entry) && (isReservedId(module) || (question.to.module !== module && !deps.relays?.(module))))) return reply({ ok: false, why: ANSWER_SAYS.noMessages }, 409)
    if (body.entered !== entry.entered) return reply({ ok: false, why: ANSWER_SAYS.askedAgain }, 409)
    const { messages } = deps
    const { to } = question
    const message = question.trackerTargets
      ? `${said.text}\n\nTracker items covered by this reply:\n${trackerDecisionAnswer(question.trackerTargets)}`
      : said.text
    if (message.length > LIMITS.MESSAGE_BODY) return reply({ ok: false, why: 'Use a shorter reply so all tracker items and revisions fit.' }, 409)
    const sent = inbox.reply(project, entry, said.text, () => messages.send(project, inboxSender(entry), message,
      { session: to }, null, question.replyTo ? { replyTo: question.replyTo } : {
        answers: question.text,
        answerItem: module === to.module && entry.session === to.session ? { module, id } : undefined,
      }))
    if (!sent.ok) return reply(sent, 409)
    deps.changed(project, sent.rev)
    deps.messagesChanged?.(project, question.to)
    return listedReply(deps, project, { ok: true, message: sent.id, ...inbox.snapshot(project) })
  }
  const done = await hostActs(deps, project, entry, said.text, body.entered)
  if (!done.ok) return reply({ ok: false, why: done.why }, 409)
  /* Marked against the question pressed: one the act asked in its place stays to be answered. */
  const marked = inbox.answer(project, module, id, said.text, { entered: entry.entered, text: entry.question?.text ?? '' })
  if (marked) deps.changed(project, marked.rev)
  return listedReply(deps, project, { ok: true, said: done.said, ...inbox.snapshot(project) })
}

export function inboxDesk(deps: InboxDeps) {
  const { inbox } = deps
  /* What was last logged per project and module, so a report said again is not logged again. */
  const logged = new Map<string, string>()

  /** What is still there, and the open entries of what is not closed, before the record is read or written. */
  function present(project: number): Present | null {
    const now = deps.present?.(project) ?? null
    if (!now) return null
    const out = inbox.retire(project, now)
    if (out.retired) deps.changed(project, out.rev)
    return now
  }

  async function route(request: Request, url: URL): Promise<Response | null> {
    if (!url.pathname.startsWith(INBOX_ROUTES.inbox.path)) return null
    if (request.method === 'GET') {
      const project = projectIn(Number(url.searchParams.get('project')))
      if (project === null || deps.pathOf(project) === undefined) {
        return reply({ ok: false, why: 'An inbox is read for a project: ?project=<id>.' }, 400)
      }
      if (url.pathname === INBOX_ROUTES.inbox.path) {
        present(project)
        return listedReply(deps, project, { ok: true, ...inbox.snapshot(project) })
      }
      if (url.pathname === INBOX_ROUTES.log.path) {
        const narrowing = narrowingIn(url.searchParams.get('scope'), url.searchParams.get('space'))
        const offset = Math.max(0, Math.floor(Number(url.searchParams.get('offset')) || 0))
        const limit = Math.min(LOG_PAGE_MAX, Math.max(1, Math.floor(Number(url.searchParams.get('limit')) || 20)))
        return reply({ ok: true, ...inbox.log(project, narrowing, offset, limit) })
      }
      if (url.pathname === INBOX_ROUTES.link.path) {
        const module = url.searchParams.get('module') ?? ''
        const id = url.searchParams.get('id') ?? ''
        if (!module || !id || module.length > 64 || id.length > 128) return reply({ ok: false, why: 'A link is read for one item: &module=&id=.' }, 400)
        return reply({ ok: true, link: deps.linkOf?.(project, module, id) ?? null })
      }
      return null
    }
    if (request.method !== 'POST') return null
    /* Only its own: a body read here is gone for the route that owns the path (the adopt routes,
       `adoptRoutes.ts`, share the prefix), which then threw "Body already used" — a silent 500. */
    if (!(INBOX_POSTS as readonly string[]).includes(url.pathname)) return null

    const text = await request.text().catch(() => '')
    if (text.length > BODY_MAX) return reply({ ok: false, why: 'That is more than an inbox takes at once.' }, 413)
    let body: Record<string, unknown> | null = null
    try {
      const parsed: unknown = JSON.parse(text)
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) body = parsed as Record<string, unknown>
    } catch {
      /* Refused below. */
    }
    if (!body) return reply({ ok: false, why: 'The body is a JSON object.' }, 400)

    /* The person's switch is about a module, not a project: answered before a project is asked for. */
    if (url.pathname === INBOX_ROUTES.use.path) {
      const module = typeof body.module === 'string' && body.module.length > 0 && body.module.length <= 64 ? body.module : null
      if (module === null) return reply({ ok: false, why: 'Use inbox names the module.' }, 400)
      if (typeof body.use !== 'boolean') return reply({ ok: false, why: 'use is true (show it in the Inbox) or false (do not).' }, 400)
      const out = inbox.use(module, body.use)
      for (const one of out.revs) deps.changed(one.project, one.rev)
      return reply({ ok: true, changed: out.changed, muted: inbox.muted() })
    }

    const project = projectIn(body.project)
    if (project === null || deps.pathOf(project) === undefined) {
      return reply({ ok: false, why: 'This names a project this host does not have.' }, 400)
    }
    const module = typeof body.module === 'string' && body.module.length > 0 && body.module.length <= 64 ? body.module : null
    const name = typeof body.name === 'string' ? body.name.slice(0, NAME_MAX) : ''

    if (url.pathname === INBOX_ROUTES.report.path) {
      if (!mayReport(module)) return notReported('A report', module)
      if (body.silent === true) return listedReply(deps, project, { ok: true, ...inbox.snapshot(project), news: [] })
      const unplaced = body.unplaced === true
      const unreported = !unplaced && body.unreported === true
      const items = unplaced || unreported ? [] : itemsIn(body.items)
      if (items === null) return reply({ ok: false, why: 'That is not a list of activity items the protocol takes.' }, 400)
      const loadedAt = typeof body.loadedAt === 'number' && Number.isFinite(body.loadedAt) ? body.loadedAt : undefined
      const now = present(project)
      if (unplaced && now?.placed?.has(module)) return listedReply(deps, project, { ok: true, ...inbox.snapshot(project), news: [] })
      const before = inbox.rev(project)
      const out = inbox.report(project, module, name, items, {
        unreported,
        unplaced,
        present: now,
        events: deps.eventsOf?.(module) ?? [],
        relays: deps.relays?.(module) ?? false,
        ...(loadedAt !== undefined ? { loadedAt } : {}),
      })
      /* A question its conversation went on from is answered (#746): put away, and the record says so. */
      const after = answeredAfter(inbox, project, module, out, !unplaced && !unreported)
      if (after.rev !== before) deps.changed(project, after.rev)
      if (!unplaced && !unreported) deps.reported?.(module, items)
      const missing = missingPlaceLine(module, items, out.unplaced ?? [])
      const key = `${project}\u0000${module}`
      if (missing !== null && logged.get(key) !== missing) console.warn(missing)
      if (missing === null) logged.delete(key)
      else logged.set(key, missing)
      return listedReply(deps, project, { ok: true, ...after.body })
    }

    if (url.pathname === INBOX_ROUTES.notice.path) {
      if (!mayReport(module)) return notReported('A notice', module)
      const line = lineSchema.safeParse(body.line)
      if (!line.success) return reply({ ok: false, why: 'That is not a notification line.' }, 400)
      const kehikko = typeof body.kehikko === 'string' && body.kehikko.length <= 200 ? body.kehikko : undefined
      const out = inbox.notice(project, module, name, line.data, kehikko)
      deps.changed(project, out.rev)
      return listedReply(deps, project, { ok: true, rev: out.rev, open: out.open, earlier: out.earlier })
    }

    if (url.pathname === INBOX_ROUTES.act.path) return actReply(deps, project, body)

    /*
     * The person's answer to a question an item asks. No module's grant applies: this page is the
     * person, and only this page reaches the route (`PAGE_ONLY`). The page sends it only on their
     * fresh press (`pressFresh`) and says so; without that it is refused. No MCP tool answers.
     */
    if (url.pathname === INBOX_ROUTES.say.path) return writeMessage(deps, project, body)
    if (url.pathname === INBOX_ROUTES.answer.path) return answerQuestion(deps, project, module, body)

    if (url.pathname === INBOX_ROUTES.migrate.path) {
      const migrated = inbox.migrate(project, body.seen, body.told)
      deps.changed(project, migrated.rev)
      return listedReply(deps, project, { ok: true, ...inbox.snapshot(project) })
    }
    return null
  }

  return { route }
}
