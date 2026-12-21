import type { Database } from 'bun:sqlite'
import { LIMITS, NOTICE_SECRET_SAYS, noticeBoardSchema, type NoticeBoard } from 'kehikot-module-protocol'
import type { RouteTable } from '../base/routes.ts'
import type { AgentMessages } from '../messages/agentMessages.ts'
import type { Here } from '../messages/doorPlaces.ts'
import { NOWHERE, type Notices, type Poster } from './notices.ts'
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

export const BODY_MAX = 64 * 1024
/** How many of a project's sessions are asked for their facts, the most recently used; and among how many tokens a poster's is found. */
export const SESSIONS_ASKED = 64
export const TOKENS_LOOKED = 4000

export interface Issue {
  path: PropertyKey[]
  message: string
}
/** A refusal's words. They never hold the text: one that looks like a key is not said again. */
export const refusal = (issue: Issue | undefined): string =>
  !issue ? 'malformed' : issue.message === NOTICE_SECRET_SAYS ? issue.message : `${issue.path.join('.') || 'params'} — ${issue.message}`

export const clip = (text: string): string => (text.length > LIMITS.REASON ? `${text.slice(0, LIMITS.REASON - 1)}…` : text)

/** A number that changes whenever the board does (FNV-1a): what is handed is worked out anew each time, and nothing of it is kept. */
function boardRev(board: Omit<NoticeBoard, 'rev'>): number {
  let hash = 0x811c9dc5
  const text = JSON.stringify(board)
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return hash >>> 0
}

export const bounded = (board: Omit<NoticeBoard, 'rev'>): NoticeBoard => noticeBoardSchema.parse({ ...board, rev: boardRev(board) })

/** Where a poster stands: its place on its own project's board, no place on another's (#556). */
export function posterPlace(here: Here, into: { id: number } | null): Poster['place'] {
  if (into && into.id !== here.project.id) return { ...NOWHERE }
  return { epic: here.epic, parts: here.parts, kehikko: here.key, space: here.space ?? null }
}

/** The board a door call acts on: the project it named (#556), else the session's own. */
export const boardIdOf = (here: Here, into: { id: number } | null): number => (into ?? here.project).id

/**
 * Protocol 2.179.0: a module's server said the place or facts of one of its sessions moved (`content.changed`, topic
 * `facts`). Only for a session of that module: the token has to name one of its own. Answers whether it was taken.
 */
export async function factsMoved(deps: Pick<NoticeDeps, 'resolve'>, sessions: Sessions, module: string, token: string): Promise<boolean> {
  const here = (await deps.resolve(token).catch(() => null))?.here ?? null
  if (!here || here.via !== 'token' || !here.token || here.module !== module) return false
  sessions.told(module, token)
  return true
}

/** The board's own `Sessions`: asked of the modules that say the board, a working session each minute while a notice names something. */
export function boardSessions(deps: NoticeDeps): Sessions {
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
