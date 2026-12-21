import type { Database } from 'bun:sqlite'
import {
  INBOX_NOTICES_MAX,
  INBOX_VIA,
  LIMITS,
  NOTICE_LIMITS,
  NOTICE_SECRET_SAYS,
  inboxNoticeActParams,
  inboxNoticeReplyParams,
  inboxNoticeUseParams,
  inboxNoticeWriteParams,
  metMessage,
  noticeBoardSchema,
  noticeEndParams,
  noticeIsFor,
  noticePostArguments,
  noticePostParams,
  noticeReadParams,
  type Notice,
  type NoticeBoard,
  type NoticeEndResult,
  type NoticeMet,
  type NoticePostResult,
} from 'kehikot-module-protocol'

import { isReservedId } from '../../src/shared/hostIds.ts'
import { NOTICES_FROM } from '../../src/shared/noticeBoard.ts'
import { at, json, type RouteTable } from '../base/routes.ts'
import { sessionIdOf, type AgentMessages } from '../messages/agentMessages.ts'
import { issuerOf, tokensOf, type Here } from '../messages/doorPlaces.ts'
import { MESSAGE_ROUTE_SAYS, type MessageAsked } from '../messages/messageRoutes.ts'
import { HOST_ID } from '../projects/kehikot.ts'
import { endedOf, NOTICES_SAY, NOWHERE, type Held, type Notices, type Poster } from './notices.ts'
import type { FactsPushes } from './factsPushes.ts'
import { Sessions, type SessionsDeps } from './sessions.ts'

/**
 * A project's notice board (protocol 2.114.0): who may post, end and read, what a session is handed, and
 * the person's acts. The record is `notices.ts`.
 *
 *  - `post_notice`, `end_notice`, `read_notices` on the host's own door (`doorNotices.ts`): the session is
 *    the one the call's place token names, the project is the token's, and a call cannot name another.
 *  - `notices.post`, `notices.end` from a module's SERVER naming its project: the module's own, with no
 *    session; and `notices.read` for the session a token it issued names.
 *  - `POST /host/place` with `notices: true`: the board for that session (`boardFor`). The host keeps
 *    nothing of what was told; the module does.
 *  - `GET /host/notices?project=N` — every open notice of the project, for the person's page. A read.
 *  - `POST /host/notices/act`, `/write`, `/reply`, `/use` — the person's acts, on their press (`pressed`),
 *    `pageOnly`. No MCP tool and no module's server reaches any: only a press keeps a notice, makes one
 *    the person's, ends another's, or turns a module's notices off.
 *
 * A module turned off posts nothing, is shown nothing, and its notices are said to no session: a session
 * that was told one hears it ended (`off`). They are still listed for the person and end as any.
 *
 * Once a minute (`tick`): what ends by itself; what the modules say of the sessions they run
 * (`sessions.ts`); and, to a session that works and whose work met a notice, the host's own message, once
 * per notice and session ever. Any other session hears it in its notes (`met` on its board). Overlaps are
 * worked out when they are asked for and never stored.
 *
 * Nothing here acts on what a notice says.
 */

export interface NoticeDeps {
  db: Database
  notices: Notices
  /** The place behind a token, as its module's record says now (`placeDesk.resolve`). */
  resolve(token: string): Promise<{ here: Here | null }>
  /** A module's registered name: the host names no module itself. */
  nameOf(module: string): string | null
  /** Whether the last sweep read a module: for a list of notices, which looks for no module on disk. */
  known(module: string): boolean
  /** Whether a module a request names is registered here, one registered since the last sweep too (`modules/newcomers.ts`). */
  registered?(module: string): boolean | Promise<boolean>
  /** The host knows the module is not running (`moduleQuiet.ts`): its sessions' notices may be out of date. */
  quiet(module: string): boolean
  hasProject(project: number): boolean
  /** Every project held here. */
  projects(): readonly number[]
  /** The id of the project held at a folder `/host/server-ask` already found. */
  projectIdAt(root: string): number | null
  /** Those of these refs that the tracker reading this host has says are merged or closed. Starts no read. */
  closedRefs(project: number, refs: readonly string[]): readonly string[]
  /** Which of these branches the project's repository has now; null when it could not be read, and nothing is known. */
  branches(project: number, names: readonly string[]): Promise<ReadonlySet<string> | null>
  /** The board changed: pages and the modules that say it read it again. */
  changed(project: number): void
  /** The board's revision, for the person's page. */
  rev(project: number): number
  messages: Pick<AgentMessages, 'send'>
  messagesChanged(project: number): void
  /** A project's id and folder, to ask modules of its sessions. */
  projectOf(project: number): { uid: string; path: string } | null
  /** Whether the person muted the host's own messages about notices (`NOTICES_FROM`) in this project. */
  muted(project: number): boolean
  /** What is shown of the sessions changed (who shares what, which notice may be out of date), and no notice did. */
  looked(project: number): void
  originOf: SessionsDeps['originOf']
  baseBranch: SessionsDeps['baseBranch']
  spelled: SessionsDeps['spelled']
  /** Injected by tests. */
  now?: () => number
  spent?: () => number
  fetch?: typeof fetch
  /** Protocol 2.179.0: the sessions' pushed moves, shared with the checkouts list (`workFacts.ts`). */
  pushes?: FactsPushes
}

export const NOTICE_ROUTE_SAYS = {
  noPress: 'A notice is acted on only on the person’s own press, and none came with it. Nothing was done.',
  noReply: 'That notice has no session to reply to.',
  sessionClosed: 'That notice’s session is closed, so there is nobody to reply to.',
  alreadyClosed: 'Every ref it names is merged or closed already, so it would end at once. Nothing was posted: leave out the refs that are done.',
  hostOwn: 'Kehikot’s own notices are not turned off.',
} as const

/** What `route` answers (`routes.ts`): the board for the person's page, and their acts on it. */
export const NOTICE_ROUTES = {
  board: { method: 'GET', path: '/host/notices' },
  act: { method: 'POST', path: '/host/notices/act', pageOnly: true },
  write: { method: 'POST', path: '/host/notices/write', pageOnly: true },
  reply: { method: 'POST', path: '/host/notices/reply', pageOnly: true },
  use: { method: 'POST', path: '/host/notices/use', pageOnly: true },
} as const satisfies RouteTable

const BODY_MAX = 64 * 1024
/** How many of a project's sessions are asked for their facts, the most recently used; and among how many tokens a poster's is found. */
const SESSIONS_ASKED = 64
const TOKENS_LOOKED = 4000

interface Issue {
  path: PropertyKey[]
  message: string
}
/** A refusal's words. They never hold the text: one that looks like a key is not said again. */
const refusal = (issue: Issue | undefined): string =>
  !issue ? 'malformed' : issue.message === NOTICE_SECRET_SAYS ? issue.message : `${issue.path.join('.') || 'params'} — ${issue.message}`

const clip = (text: string): string => (text.length > LIMITS.REASON ? `${text.slice(0, LIMITS.REASON - 1)}…` : text)

/** A number that changes whenever the board does (FNV-1a): what is handed is worked out anew each time, and nothing of it is kept. */
function boardRev(board: Omit<NoticeBoard, 'rev'>): number {
  let hash = 0x811c9dc5
  const text = JSON.stringify(board)
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return hash >>> 0
}

const bounded = (board: Omit<NoticeBoard, 'rev'>): NoticeBoard => noticeBoardSchema.parse({ ...board, rev: boardRev(board) })

/** Where a poster stands: its place on its own project's board, no place on another's (#556). */
function posterPlace(here: Here, into: { id: number } | null): Poster['place'] {
  if (into && into.id !== here.project.id) return { ...NOWHERE }
  return { epic: here.epic, parts: here.parts, kehikko: here.key, space: here.space ?? null }
}

/** The board a door call acts on: the project it named (#556), else the session's own. */
const boardIdOf = (here: Here, into: { id: number } | null): number => (into ?? here.project).id

/**
 * Protocol 2.179.0: a module's server said the place or facts of one of its sessions moved (`content.changed`, topic
 * `facts`). Only for a session of that module: the token has to name one of its own. Answers whether it was taken.
 */
async function factsMoved(deps: Pick<NoticeDeps, 'resolve'>, sessions: Sessions, module: string, token: string): Promise<boolean> {
  const here = (await deps.resolve(token).catch(() => null))?.here ?? null
  if (!here || here.via !== 'token' || !here.token || here.module !== module) return false
  sessions.told(module, token)
  return true
}

/** The board's own `Sessions`: asked of the modules that say the board, a working session each minute while a notice names something. */
function boardSessions(deps: NoticeDeps): Sessions {
  const { notices } = deps
  return new Sessions({
    asksOf: (module) => deps.known(module) && notices.saysBoard(module),
    originOf: deps.originOf,
    nameOf: deps.nameOf,
    baseBranch: deps.baseBranch,
    spelled: deps.spelled,
    now: deps.now ?? Date.now,
    ...(deps.spent ? { spent: deps.spent } : {}),
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.pushes ? { pushes: deps.pushes } : {}),
    askWorking: true,
  })
}

export function noticeDesk(deps: NoticeDeps) {
  const { db, notices } = deps
  const sessions = boardSessions(deps)

  /** The session a resolved place is, as a poster and a reader. A conversation carried on under another id keeps what it posted. */
  function posterOf(here: Here & { module: string }, token: string, into: { id: number } | null = null): Poster {
    const session = sessionIdOf(here.conversation, token)
    sessions.heard(token)
    if (here.conversation) notices.follow(here.project.id, here.module, token, session)
    return { module: here.module, name: deps.nameOf(here.module) ?? here.module, session, token, place: posterPlace(here, into) }
  }

  const isSession = (here: Here | null | undefined): here is Here & { module: string; token: string } => Boolean(here && here.via === 'token' && here.module && here.token)

  /** Its session is known not to work now, or its module not to run: said in words beside the notice, and nothing ends. */
  const asIs = (held: Held): Notice =>
    held.notice.from.session !== null && (deps.quiet(held.notice.from.module) || sessions.stale(held.token)) ? { ...held.notice, stale: true } : held.notice

  /** End what ends by itself now, before anything is said. `gone`: branches just read to be gone. */
  function settle(project: number, gone: ReadonlySet<string> = new Set()): void {
    const ended = notices.settle(project, ({ notice, branchSeen, token }) => ({
      ...(notice.about.refs?.length ? { closedRefs: deps.closedRefs(project, notice.about.refs) } : {}),
      ...(notice.about.branch !== undefined ? { branchGone: branchSeen && gone.has(notice.about.branch) } : {}),
      sessionClosed: sessions.closed(token),
    }))
    if (ended) deps.changed(project)
  }

  /** Look at the branches the project's notices name: those seen there and gone now end theirs. Asks git nothing when none is named. */
  async function look(project: number): Promise<void> {
    const named = (): Held[] => notices.open(project).filter(({ notice }) => notice.about.branch !== undefined && !notice.permanent && !notice.from.person)
    const names = [...new Set(named().map(({ notice }) => notice.about.branch!))]
    if (!names.length) return
    const there = await deps.branches(project, names).catch(() => null)
    if (!there) return
    for (const held of named()) if (!held.branchSeen && there.has(held.notice.about.branch!)) notices.sawBranch(held.notice.id)
    settle(project, new Set(names.filter((one) => !there.has(one))))
  }

  /** Whether a notice names what facts are needed to tell: paths, a branch or refs. */
  const namesSomething = ({ about }: Notice): boolean => Boolean(about.paths?.length || about.refs?.length || about.branch !== undefined)

  /** What the modules say of the project's sessions, when it is due; and what follows from it: ends, and the host's messages. */
  async function ask(project: number): Promise<void> {
    const at = deps.projectOf(project)
    if (!at) return
    const facts = said(project).some(({ notice }) => namesSomething(notice))
    /* The project's own tokens, most recently used first: one filed under another project since is not asked here. */
    const filed = tokensOf(db, at.uid, TOKENS_LOOKED)
    const posters = new Set(notices.open(project).flatMap(({ notice, token }) => (token !== null && !notice.permanent ? [token] : [])))
    const tokens = filed.filter((one, i) => posters.has(one.token) || (facts && i < SESSIONS_ASKED))
    await sessions.look({ id: project, path: at.path }, tokens, facts, (module, token, session) => notices.follow(project, module, token, session))
    settle(project)
    await tellMet(project)
    const shown = `${sessions.shown(project)} ${JSON.stringify(notices.open(project).map((held) => [held.notice.id, asIs(held).stale ?? false]))}`
    const was = shownBefore.get(project)
    shownBefore.set(project, shown)
    if (was !== undefined && was !== shown) deps.looked(project)
  }
  const shownBefore = new Map<number, string>()

  /** The notices that may be met by this session's work and were not said to it: never by one of a module turned off. */
  const unsaid = (project: number, to: { module: string; session: string; token: string }, but: 'message' | null): Held[] =>
    notices.off().has(to.module) ? [] : said(project).filter(({ notice }) => namesSomething(notice) && (but === null ? notices.metSaid(notice.id, to) === null : notices.metSaid(notice.id, to) !== but))

  /** To each session that works: one message for each notice its work met, once. One not kept is left for its notes. */
  async function tellMet(project: number): Promise<void> {
    if (deps.muted(project)) return
    for (const to of sessions.workers(project)) {
      const open = unsaid(project, to, null)
      let told = 0
      for (const met of sessions.met(to.token, open)) {
        const { notice } = open.find((one) => one.notice.id === met.id)!
        const you = { module: to.module, session: to.session }
        const sent = deps.messages.send(project, { ...NOTICES_FROM, session: '', epic: null, parts: [], kehikko: null }, metMessage(notice, met, you), { session: you }, null, { kind: 'report', notice: true })
        if (!sent.ok) continue
        notices.sayMet(notice.id, to, 'message')
        told += 1
      }
      if (told) deps.messagesChanged(project)
      /* Matching many files is the host's own time: others are answered between two sessions. */
      await new Promise((done) => setTimeout(done, 0))
    }
  }

  /** What its work met, for a session's notes: not what it was told as a message, and nothing while it works (it is told so). */
  function metFor(project: number, reader: Poster, handed: readonly Notice[]): NoticeMet[] {
    if (reader.session === null || reader.token === null || sessions.working(reader.token)) return []
    const to = { module: reader.module, session: reader.session, token: reader.token }
    const here = new Set(handed.map((one) => one.id))
    const met = sessions.met(reader.token, unsaid(project, to, 'message').filter(({ notice }) => here.has(notice.id)))
    /* Handed to a session at a prompt is said to it: no message follows. */
    for (const one of met) notices.sayMet(one.id, to, 'notes')
    return met
  }

  /** Once a minute: what ends by itself, and what the modules say of their sessions, so that a session hears of it without anybody reading the board. */
  let ticking = false
  async function tick(): Promise<void> {
    if (ticking) return
    ticking = true
    try {
      for (const project of notices.projects()) {
        settle(project)
        await look(project)
        await ask(project)
      }
    } finally {
      ticking = false
    }
  }

  /** The open notices that are said to anybody: not those of a module the person turned off. */
  const said = (project: number): Held[] => {
    const off = notices.off()
    return notices.open(project).filter(({ notice }) => notice.from.person || !off.has(notice.from.module))
  }

  /** What one session is handed; null while its module's notices are off. */
  function boardOf(project: number, reader: Poster): NoticeBoard | null {
    const off = notices.off()
    if (off.has(reader.module)) return null
    settle(project)
    const open = said(project)
      .filter(({ notice }) => noticeIsFor(notice, reader))
      .map(asIs)
    const silenced = notices
      .open(project)
      .filter(({ notice }) => !notice.from.person && off.has(notice.from.module) && noticeIsFor(notice, reader))
      .map(({ notice }) => ({ id: notice.id, at: new Date(off.get(notice.from.module)!).toISOString(), why: 'off' as const }))
    const ended = notices.ended(project).filter(({ notice }) => noticeIsFor(notice, reader)).map(endedOf)
    const handed = open.slice(0, NOTICE_LIMITS.BOARD)
    return bounded({
      notices: handed,
      more: Math.max(0, open.length - NOTICE_LIMITS.BOARD),
      ended: [...silenced, ...ended].slice(0, NOTICE_LIMITS.BOARD_ENDED),
      overlaps: reader.session === null ? [] : sessions.overlaps(project, { ...reader, session: reader.session }),
      met: metFor(project, reader, handed),
    })
  }

  /** The board for the session behind a token, for `POST /host/place`: null (nothing is said of notices) when it has no readable record, or its module is off. */
  function boardFor(here: Here | null, token: string): NoticeBoard | null {
    if (!here || here.via !== 'token' || !here.module) return null
    return boardOf(here.project.id, posterOf(here as Here & { module: string }, token))
  }

  /** Post for a poster, its params as they came: the schema, the refs, then the caps. */
  function post(project: number, poster: Poster, raw: unknown): { ok: true; result: NoticePostResult; wants: boolean } | { ok: false; why: string } {
    const params = noticePostParams.safeParse(raw ?? {})
    if (!params.success) return { ok: false, why: refusal(params.error.issues[0]) }
    settle(project)
    const refs = params.data.about?.refs ?? []
    const closed = refs.length ? deps.closedRefs(project, refs) : []
    if (refs.length && refs.every((one) => closed.includes(one))) return { ok: true, wants: false, result: { outcome: 'declined', id: null, until: null, why: NOTICE_ROUTE_SAYS.alreadyClosed } }
    const result = notices.post(project, poster, params.data)
    if (result.outcome === 'posted') {
      deps.changed(project)
      if (params.data.about?.branch !== undefined) void look(project).catch(() => undefined)
    }
    return { ok: true, result, wants: params.data.wants === 'permanent' }
  }

  function end(project: number, poster: Poster, raw: unknown): { ok: true; id: number; result: NoticeEndResult } | { ok: false; why: string } {
    const params = noticeEndParams.safeParse(raw ?? {})
    if (!params.success) return { ok: false, why: refusal(params.error.issues[0]) }
    settle(project)
    const result = notices.end(project, poster, params.data.id)
    if (result.outcome === 'ended') deps.changed(project)
    return { ok: true, id: params.data.id, result }
  }

  /* ---- the host's own door: the session the call's token names, in its project ---- */

  const door = {
    isSession,
    /* `into`: the project the call named (#556); absent or null, the session's own. */
    post: (here: Here & { module: string; token: string }, args: Record<string, unknown>, into: { id: number } | null = null) =>
      post(boardIdOf(here, into), posterOf(here, here.token, into), noticePostArguments(args)),
    end: (here: Here & { module: string; token: string }, args: Record<string, unknown>, into: { id: number } | null = null) =>
      end(boardIdOf(here, into), posterOf(here, here.token, into), { id: args.id }),
    /** The whole board of the project (`to` says who is told, not who may know), or only what is for this place. Null while off. */
    read(here: Here & { module: string; token: string }, onlyHere: boolean, into: { id: number } | null = null): { board: NoticeBoard; you: { module: string; session: string } } | null {
      const reader = posterOf(here, here.token, into)
      if (notices.off().has(here.module)) return null
      const project = boardIdOf(here, into)
      settle(project)
      const you = { module: reader.module, session: reader.session! }
      const own = (notice: Notice): boolean => notice.from.module === you.module && notice.from.session === you.session
      const listed = said(project)
        .map(asIs)
        .filter((notice) => !onlyHere || own(notice) || noticeIsFor(notice, reader))
      return { board: { rev: 0, notices: listed, more: 0, ended: [], overlaps: sessions.overlaps(project, { ...reader, ...you }), met: [] }, you }
    },
  }

  /* ---- a module's server, its pass and grant held already ---- */

  async function serverAnswer(module: string, method: string, params: unknown, root: string | null = null): Promise<MessageAsked> {
    const failed = (why: string): MessageAsked => ({ ok: false, reason: 'failed', error: clip(`${method}: ${why}`) })
    if (method === 'notices.read') {
      const asked = noticeReadParams.safeParse(params ?? {})
      if (!asked.success) return failed(refusal(asked.error.issues[0]))
      const issued = issuerOf(db, asked.data.token)
      if (!issued) return { ok: false, refused: 'project', error: MESSAGE_ROUTE_SAYS.noSession }
      if (issued.module !== module) return { ok: false, reason: 'failed', error: MESSAGE_ROUTE_SAYS.notYours }
      const { here } = await deps.resolve(asked.data.token).catch(() => ({ here: null }))
      if (!here || here.via !== 'token') return { ok: false, reason: 'failed', error: MESSAGE_ROUTE_SAYS.noPlace }
      return { ok: true, data: boardFor(here, asked.data.token) ?? noticeBoardSchema.parse({}) }
    }
    const project = root === null ? null : deps.projectIdAt(root)
    if (project === null) return { ok: false, refused: 'project', error: MESSAGE_ROUTE_SAYS.noProject }
    const poster: Poster = { module, name: deps.nameOf(module) ?? module, session: null, token: null, place: { ...NOWHERE } }
    if (method === 'notices.post') {
      const out = post(project, poster, params)
      return out.ok ? { ok: true, data: out.result } : failed(out.why)
    }
    if (method === 'notices.end') {
      const out = end(project, poster, params)
      return out.ok ? { ok: true, data: out.result } : failed(out.why)
    }
    return failed('not a notice method')
  }

  /* ---- the person ---- */

  /** The notices whose author proposes to keep them: what the Inbox holds of the board. Never one of a module turned off. */
  const proposals = (project: number): Notice[] => said(project).flatMap(({ notice }) => (notice.wants === 'permanent' ? [notice] : []))

  const projectOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value > 0 && deps.hasProject(value) ? value : null)

  function boardAnswer(url: URL) {
    const project = projectOf(Number(url.searchParams.get('project')))
    if (project === null) return json({ ok: false, why: 'A board is read for a project: ?project=<id>.' }, 400)
    settle(project)
    return json({
      ok: true,
      rev: deps.rev(project),
      notices: notices
        .open(project)
        .slice(0, INBOX_NOTICES_MAX)
        .map((held) => ({ ...asIs(held), replies: held.notice.from.session !== null && deps.known(held.notice.from.module) && !sessions.closed(held.token) })),
      overlaps: sessions.pairs(project).slice(0, INBOX_NOTICES_MAX),
      off: [...notices.off().keys()],
      ended: notices.ended(project).length,
    })
  }

  async function route(request: Request, url: URL): Promise<Response | null> {
    if (at(NOTICE_ROUTES.board, request, url)) return boardAnswer(url)
    const spec = [NOTICE_ROUTES.act, NOTICE_ROUTES.write, NOTICE_ROUTES.reply, NOTICE_ROUTES.use].find((one) => at(one, request, url))
    if (!spec) return null
    const text = await request.text().catch(() => '')
    let body: { project?: unknown; pressed?: unknown; params?: unknown } | null = null
    try {
      const read: unknown = text.length <= BODY_MAX ? JSON.parse(text) : null
      if (typeof read === 'object' && read !== null && !Array.isArray(read)) body = read
    } catch {
      /* Refused below. */
    }
    if (!body) return json({ ok: false, why: 'The body is a JSON object.' }, 400)
    if (body.pressed !== true) return json({ ok: false, why: NOTICE_ROUTE_SAYS.noPress }, 403)
    const malformed = (issue: Issue | undefined): Response => json({ ok: false, why: clip(refusal(issue)) }, 400)

    /* The switch is about a module, on this machine: every project's board may read otherwise after it. */
    if (spec === NOTICE_ROUTES.use) {
      const asked = inboxNoticeUseParams.safeParse(body.params)
      if (!asked.success) return malformed(asked.error.issues[0])
      const { module, use } = asked.data
      if (isReservedId(module)) return json({ ok: true, data: { outcome: 'declined', changed: 0, why: NOTICE_ROUTE_SAYS.hostOwn } })
      const changed = notices.use(module, use)
      if (changed) for (const project of deps.projects()) deps.changed(project)
      return json({ ok: true, data: { outcome: 'done', changed: changed ? 1 : 0, why: '' } })
    }

    const project = projectOf(body.project)
    if (project === null) return json({ ok: false, why: 'This names a project this host does not have.' }, 400)
    settle(project)

    if (spec === NOTICE_ROUTES.act) {
      const asked = inboxNoticeActParams.safeParse(body.params)
      if (!asked.success) return malformed(asked.error.issues[0])
      const out = notices.act(project, asked.data)
      if (out.outcome === 'done') deps.changed(project)
      return json({ ok: true, data: out })
    }
    if (spec === NOTICE_ROUTES.write) {
      const asked = inboxNoticeWriteParams.safeParse(body.params)
      if (!asked.success) return malformed(asked.error.issues[0])
      const out = notices.write(project, { module: HOST_ID, name: INBOX_VIA }, asked.data)
      if (out.outcome === 'posted') deps.changed(project)
      return json({ ok: true, data: out })
    }
    const asked = inboxNoticeReplyParams.safeParse(body.params)
    if (!asked.success) return malformed(asked.error.issues[0])
    const held = notices.one(project, asked.data.id)
    if (!held) return json({ ok: true, data: { outcome: 'no-such-notice', why: NOTICES_SAY.none } })
    const { module, session } = held.notice.from
    if (session === null || !((await deps.registered?.(module)) ?? deps.known(module))) return json({ ok: true, data: { outcome: 'declined', why: NOTICE_ROUTE_SAYS.noReply } })
    const there = deps.projectOf(project)
    if (held.token !== null && there && notices.saysBoard(module) && (await sessions.closedNow(module, held.token, there.path))) {
      settle(project)
      return json({ ok: true, data: { outcome: 'declined', why: NOTICE_ROUTE_SAYS.sessionClosed } })
    }
    /* As an answer from the Inbox is sent: the person's own message, to that session alone. The notice stays. */
    const sent = deps.messages.send(
      project,
      { module: HOST_ID, name: INBOX_VIA, session: '', epic: null, parts: [], kehikko: null, person: true },
      asked.data.body,
      { session: { module, session } },
      null,
      { answers: held.notice.text },
    )
    if (sent.ok) deps.messagesChanged(project)
    return json({ ok: true, data: sent.ok ? { outcome: 'sent', why: '' } : { outcome: 'declined', why: sent.why } })
  }

  /** A tracker reading landed: the refs some notices name may be done. */
  function trackersRead(project: number): void {
    settle(project)
  }

  /** A module was uninstalled. */
  function moduleGone(module: string): void {
    for (const project of notices.moduleGone(module)) deps.changed(project)
    sessions.pushes.moduleGone(module)
  }

  const factsTold = (module: string, token: string) => factsMoved(deps, sessions, module, token)

  return { door, boardFor, serverAnswer, proposals, route, tick, trackersRead, moduleGone, factsTold }
}

export type NoticeDesk = ReturnType<typeof noticeDesk>
