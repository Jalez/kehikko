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
  noticeBoardSchema,
  noticeEndParams,
  noticeIsFor,
  noticePostArguments,
  noticePostParams,
  noticeReadParams,
  type Notice,
  type NoticeBoard,
  type NoticeEndResult,
  type NoticePostResult,
  type NoticeReader,
} from 'kehikot-module-protocol'

import { isHostModule } from '../../src/shared/inbox.ts'
import { at, json, type RouteTable } from '../base/routes.ts'
import { sessionIdOf, type AgentMessages } from '../messages/agentMessages.ts'
import { issuerOf, type Here } from '../messages/doorPlaces.ts'
import { MESSAGE_ROUTE_SAYS, type MessageAsked } from '../messages/messageRoutes.ts'
import { HOST_ID } from '../projects/kehikot.ts'
import { endedOf, NOTICES_SAY, NOWHERE, type Held, type Notices, type Poster } from './notices.ts'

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
 * Nothing here acts on what a notice says.
 */

export interface NoticeDeps {
  db: Database
  notices: Notices
  /** The place behind a token, as its module's record says now (`placeDesk.resolve`). */
  resolve(token: string): Promise<{ here: Here | null }>
  /** A module's registered name: the host names no module itself. */
  nameOf(module: string): string | null
  /** Whether a module is registered here. */
  known(module: string): boolean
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
  log?(line: string): void
}

export const NOTICE_ROUTE_SAYS = {
  noPress: 'A notice is acted on only on the person’s own press, and none came with it. Nothing was done.',
  noReply: 'That notice has no session to reply to.',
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

export function noticeDesk(deps: NoticeDeps) {
  const { db, notices } = deps

  /** The session a resolved place is, as a poster and a reader. A conversation carried on under another id keeps what it posted. */
  function posterOf(here: Here & { module: string }, token: string): Poster {
    const session = sessionIdOf(here.conversation, token)
    if (here.conversation) notices.follow(here.project.id, here.module, token, session)
    return { module: here.module, name: deps.nameOf(here.module) ?? here.module, session, token, place: { epic: here.epic, parts: here.parts, kehikko: here.key, space: here.space ?? null } }
  }

  const isSession = (here: Here | null | undefined): here is Here & { module: string; token: string } => Boolean(here && here.via === 'token' && here.module && here.token)

  /** The session's module may be behind: said in words beside the notice, and nothing ends. */
  const asIs = (held: Held): Notice => (held.notice.from.session !== null && deps.quiet(held.notice.from.module) ? { ...held.notice, stale: true } : held.notice)

  /** End what ends by itself now, before anything is said. `gone`: branches just read to be gone. */
  function settle(project: number, gone: ReadonlySet<string> = new Set()): void {
    const ended = notices.settle(project, ({ notice, branchSeen }) => ({
      ...(notice.about.refs?.length ? { closedRefs: deps.closedRefs(project, notice.about.refs) } : {}),
      ...(notice.about.branch !== undefined ? { branchGone: branchSeen && gone.has(notice.about.branch) } : {}),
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

  /** Once a minute: end what ends by itself, so that a session hears of it without anybody reading the board. */
  async function tick(): Promise<void> {
    for (const project of notices.projects()) {
      settle(project)
      await look(project)
    }
  }

  /** The open notices that are said to anybody: not those of a module the person turned off. */
  const said = (project: number): Held[] => {
    const off = notices.off()
    return notices.open(project).filter(({ notice }) => notice.from.person || !off.has(notice.from.module))
  }

  /** What one session is handed; null while its module's notices are off. */
  function boardOf(project: number, reader: NoticeReader & { module: string }): NoticeBoard | null {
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
    return bounded({
      notices: open.slice(0, NOTICE_LIMITS.BOARD),
      more: Math.max(0, open.length - NOTICE_LIMITS.BOARD),
      ended: [...silenced, ...ended].slice(0, NOTICE_LIMITS.BOARD_ENDED),
      overlaps: [],
      met: [],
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
    post: (here: Here & { module: string; token: string }, args: Record<string, unknown>) => post(here.project.id, posterOf(here, here.token), noticePostArguments(args)),
    end: (here: Here & { module: string; token: string }, args: Record<string, unknown>) => end(here.project.id, posterOf(here, here.token), { id: args.id }),
    /** The whole board of the project (`to` says who is told, not who may know), or only what is for this place. Null while off. */
    read(here: Here & { module: string; token: string }, onlyHere: boolean): { board: NoticeBoard; you: { module: string; session: string } } | null {
      const reader = posterOf(here, here.token)
      if (notices.off().has(here.module)) return null
      const project = here.project.id
      settle(project)
      const you = { module: reader.module, session: reader.session! }
      const own = (notice: Notice): boolean => notice.from.module === you.module && notice.from.session === you.session
      const listed = said(project)
        .map(asIs)
        .filter((notice) => !onlyHere || own(notice) || noticeIsFor(notice, reader))
      return { board: { rev: 0, notices: listed, more: 0, ended: [], overlaps: [], met: [] }, you }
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

  async function route(request: Request, url: URL): Promise<Response | null> {
    if (at(NOTICE_ROUTES.board, request, url)) {
      const project = projectOf(Number(url.searchParams.get('project')))
      if (project === null) return json({ ok: false, why: 'A board is read for a project: ?project=<id>.' }, 400)
      settle(project)
      return json({
        ok: true,
        rev: deps.rev(project),
        notices: notices
          .open(project)
          .slice(0, INBOX_NOTICES_MAX)
          .map((held) => ({ ...asIs(held), replies: held.notice.from.session !== null && deps.known(held.notice.from.module) })),
        overlaps: [],
        off: [...notices.off().keys()],
        ended: notices.ended(project).length,
      })
    }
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
      if (isHostModule(module)) return json({ ok: true, data: { outcome: 'declined', changed: 0, why: NOTICE_ROUTE_SAYS.hostOwn } })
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
    if (session === null || !deps.known(module)) return json({ ok: true, data: { outcome: 'declined', why: NOTICE_ROUTE_SAYS.noReply } })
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
  }

  return { door, boardFor, serverAnswer, proposals, route, tick, trackersRead, moduleGone }
}

export type NoticeDesk = ReturnType<typeof noticeDesk>
