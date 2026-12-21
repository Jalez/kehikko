import {
  LIMITS,
  METHODS,
  SERVER_ASK_PATH,
  SERVER_METHODS,
  SERVER_PASS_PATH,
  needsProject,
  serverAskSchema,
  serverPassResult,
  sessionsPlaceOfParams,
  spacePressRefusal,
  restartReleaseParams, tasksReportParams,
  type ServerAskRefusal,
  type RestartReleaseParams, type RestartReleaseResult, type TasksReportParams,
  type ServicesCallResult,
  type SpacesLinkResult,
  type TasksReportResult,
  type ServerAskResult,
} from 'kehikot-module-protocol'

import { hold } from '../../src/shared/grants.ts'
import { declinedEdit, pressedOnly } from '../../src/shared/spaceEditMethods.ts'
import type { Asker } from '../trackers/reading.ts'
import type { Source } from '../trackers/sources.ts'
import type { Answer } from './answers.ts'
import type { MessageAsked } from '../messages/messageRoutes.ts'
import { tag, untraced } from '../base/traffic.ts'
import type { RouteTable } from '../base/routes.ts'

/**
 * A module's SERVER asking this host a question (protocol 2.19.0): `POST /host/server-ask`.
 *
 * The page's questions come through the frame and `/host/call`; a module's server has no frame, and
 * its MCP door needs the same tracker reading to answer an agent with no page open. This route
 * answers it what the page would be answered, from the same reading, held to the same grant.
 *
 * ## Who is asking
 *
 * The question names a module and carries a pass the module's server minted for it. Before
 * anything else is looked at, the host asks the module at its REGISTERED origin — the registry's
 * address, never one in the question — whether it minted that pass (`SERVER_PASS_PATH`, answered by
 * the protocol's doors, spent by the asking). Only the process serving there can say yes, so a
 * program that merely names a module gets nothing.
 *
 * ## What it may ask
 *
 * `SERVER_METHODS` only — reads that need no frame — each held to the manifest the last sweep read
 * (`hold`, the same rule `/host/call` and the canvas use), about a project this host holds. The
 * answer is `answer()` in `answers.ts`, the page's own decision table, so the two cannot differ. It
 * reads the stored reading: a question costs no tracker request a page's question would not. One
 * difference: a ref a server names may be an agent's at the module's own door, which nothing here can
 * tell, so `tracker.get` is held to the agent's rule (`Asker`): no repository but the project's own
 * sources comes to be read for it.
 */

export interface ServerAskDeps {
  /** Whether a module is registered here, one registered since the last sweep too (`newcomers.ts`). */
  known(module: string): boolean | Promise<boolean>
  /** The module's registered origin, or null. */
  originOf(module: string): Promise<string | null>
  /** Whether its manifest, as the last sweep read it, asks for the capability. */
  may(module: string, capability: string): boolean
  /** A call answered though undeclared (`ANSWERED_UNDECLARED`), for one line in the log. */
  undeclared?(module: string, method: string, capability: string): void
  /** A call the module vouched for passed the launch (`unkeyed.ts`): it reaches this host, so the Inbox stops saying it cannot. */
  vouchedFor?(module: string): void
  /** The project this host holds at that folder, or null. Never the unpicked home fallback. */
  projectAt(folder: string): string | null
  /**
   * The page's answer to the call, in that project — or in none, for a question about this computer (`traffic.*`, 2.20.0).
   * Waited for where it waits on something (`answerCall`: `steps.status`, protocol 2.119.0).
   */
  answer(module: string, method: string, params: unknown, root: string | null, asker?: Asker): Answer | Promise<Answer>
  /** The project's own sources (`Trackers.own`). Absent: none, so no ref that names its repository is read for a server. */
  own?(root: string): Promise<readonly Source[]>
  /**
   * `messages.send` and `messages.read` (protocol 2.41.0), and `messages.notify` (2.54.0), answered for
   * the session the call's token names (`messageRoutes.ts`): the project is the token's, so these name
   * none. `messages.notifySession` (2.81.0): the session its id names, found by the host. Absent: refused.
   */
  messages?(module: string, method: string, params: unknown, root?: string | null): Promise<MessageAsked>
  /**
   * `notices.post` and `notices.end` (protocol 2.114.0), the module's own in the project the question
   * names, and `notices.read` for the session its token names, whose project is the token's
   * (`server/notices/noticeRoutes.ts`). Absent: refused.
   */
  notices?(module: string, method: string, params: unknown, root?: string | null): Promise<MessageAsked>
  /**
   * `sessions.placeOf` (protocol 2.85.0): the place the session with this id is filed under in the
   * project at `root`, from the records the door reads (`placeOfSession` in `placeRoutes.ts`). Absent:
   * answered with no place.
   */
  placeOf?(root: string, session: string): Promise<{ epic: string | null; parts: string[]; kehikko: string | null; space?: string[] } | null>
  /**
   * `tasks.report` (protocol 2.99.0): what became of a task this module accepted from this host's
   * `agent.tasks` start. Absent: answered `unknown`.
   */
  tasks?(module: string, report: TasksReportParams): TasksReportResult
  /**
   * `restart.release` (protocol 2.110.0): a restart this host asked a work queue to hold may go, or was
   * cancelled there. Absent: answered `unknown`.
   */
  restart?(module: string, params: RestartReleaseParams): RestartReleaseResult
  /**
   * `services.call` (protocol 2.116.0): another module's service, for the conversation the call's token
   * names (`server/agents/serviceCalls.ts`). `named`: the question names a project, which is then the
   * conversation's or it is declined. Absent: refused.
   */
  calls?(module: string, params: unknown, asked: { named: boolean; project: string | null }): Promise<ServicesCallResult>
  /**
   * `spaces.link` (protocol 2.132.0): an agent's edit of the links between spaces, for the conversation the call's token
   * names (`SpaceMap.fromServer`): the project is that conversation's. `named`: the question names a project, which is
   * then the conversation's or it is declined. Absent: refused.
   */
  spaceLink?(params: unknown, asked: { named: boolean; project: string | null }): Promise<SpacesLinkResult>
  /**
   * Read this module's manifest again now, when a question would be refused for a capability the last
   * sweep's reading does not hold: a module that has just started (or was just updated) asks at once,
   * before the next sweep has read what it declares. True when the reading changed. At most once every
   * few seconds per module; absent, the last sweep's reading is the answer.
   */
  reread?(module: string): Promise<boolean>
  /** Injected by tests. */
  fetch?: typeof fetch
}

/** How long a module gets to say whether it minted a pass. */
const VOUCH_MS = LIMITS.HOST_ASK_MS
/** A `services.call` body of `SERVICE_CALL_BYTES`, and the question around it: past it the call is declined in words, not here. */
const BODY_MAX = 2 * LIMITS.SERVICE_CALL_BYTES

const reply = (body: ServerAskResult | { ok: false; error: string }, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

const refused = (refused: ServerAskRefusal, error: string, reason: 'failed' | 'unknown-module' = 'failed'): Response =>
  reply({ ok: false, reason, error: error.slice(0, LIMITS.REASON), refused })

/** The sentences a module's author reads. */
export const SERVER_ASK_SAYS = {
  module: 'This host has no module registered under that id, so it answers nothing for it.',
  pass:
    'The module at its registered address did not vouch for this question’s pass: it is not the process serving there, or it runs a protocol before 2.19.0, which has no pass door. Nothing was answered.',
  project: 'This host holds no project at that folder, so there is no reading to answer from.',
} as const

/** What this desk answers (`routes.ts`): a module's server asking, with its pass; any other method there is a 405. */
export const SERVER_ASK_ROUTES = {
  ask: { method: 'POST', path: SERVER_ASK_PATH },
} as const satisfies RouteTable

/** The page's own answer, as a response; `tracker.get` held to the agent's rule (`Asker`): nothing here can say whether an agent or the person named its refs. */
async function answered(deps: ServerAskDeps, asked: { module: string; method: string; params: unknown; project: string; root: string | null }): Promise<Response> {
  const { module, method, params, root } = asked
  const asker: Asker | undefined = method === 'tracker.get' && root ? { by: 'server', own: (await deps.own?.(root)) ?? [] } : undefined
  /* Taken off the list while its remotes were asked: asking the reading now would hold it again. */
  if (asker && deps.projectAt(asked.project) !== root) return refused('project', SERVER_ASK_SAYS.project)
  const said = await deps.answer(module, method, params, root, asker)
  return reply(said.ok ? { ok: true, data: said.data } : { ok: false, reason: said.reason, error: said.error.slice(0, LIMITS.REASON) })
}

/** The questions that are about something this host itself started or holds, whose project the host knows; null for any other. */
async function ofTheHost(deps: ServerAskDeps, module: string, method: string, params: unknown, project: string | undefined): Promise<Response | null> {
  /* Protocol 2.99.0: what became of a task this host handed the module. The host knows its project. */
  if (method === 'tasks.report') {
    const report = tasksReportParams.safeParse(params)
    if (!report.success) return reply({ ok: false, reason: 'failed', error: 'tasks.report takes { session, outcome: started | failed, conversation?, why? }.' })
    return reply({ ok: true, data: deps.tasks?.(module, report.data) ?? { outcome: 'unknown', why: 'This host started no such task with this module.' } })
  }
  /* Protocol 2.116.0: another module's service, for the conversation a token names: the project is that conversation's. */
  if (method === 'services.call') {
    if (!deps.calls) return reply({ ok: false, reason: 'failed', error: 'This host relays no calls.' })
    return reply({ ok: true, data: await deps.calls(module, params, { named: project !== undefined, project: project === undefined ? null : deps.projectAt(project) }) })
  }
  /* Protocol 2.132.0: an agent's edit of the links, for the conversation a token names: the project is that conversation's. */
  if (method === 'spaces.link') {
    if (!deps.spaceLink) return reply({ ok: false, reason: 'failed', error: 'This host edits no links for a module’s server.' })
    return reply({ ok: true, data: await deps.spaceLink(params, { named: project !== undefined, project: project === undefined ? null : deps.projectAt(project) }) })
  }
  /* Protocol 2.110.0: a restart this host asked a work queue to hold. Names no project. */
  if (method === 'restart.release') {
    const release = restartReleaseParams.safeParse(params)
    if (!release.success) return reply({ ok: false, reason: 'failed', error: 'restart.release takes { token, go }.' })
    return reply({ ok: true, data: deps.restart?.(module, release.data) ?? { outcome: 'unknown', why: 'This host holds no restart.' } })
  }
  return null
}

/**
 * What is said of a question by its method alone, before the pass is checked: it names nothing about the module or a
 * project. A method this host does not know at all is newer than it (protocol 2.22.0): a call it is too old for, not a
 * malformed question. One it knows and answers only to a page (`parts.set`) stays a 400 below. A method only the
 * person's press asks (`SPACE_PRESSED_METHODS`: `spaces.parent`, `spaces.unqueue`, 2.161.0) is never a server's:
 * declined in the method's own shape and words (`spacePressRefusal`), for any module. Null: go on.
 */
function beforeThePass(named: unknown): Response | null {
  if (pressedOnly(named)) return reply({ ok: true, data: declinedEdit(named, spacePressRefusal({ kind: 'server', placed: false }, named) ?? '') })
  if (typeof named !== 'string' || named.length > LIMITS.METHOD || Object.hasOwn(METHODS, named) || (SERVER_METHODS as readonly string[]).includes(named)) return null
  return reply({
    ok: false,
    reason: 'unknown-method',
    declined: 'host-too-old',
    error: 'This host’s server does not answer that method. A newer Kehikot may.',
  })
}

/** Whether the module at its registered origin minted this pass. Fails closed. */
async function vouchedBy(deps: ServerAskDeps, module: string, pass: string): Promise<boolean> {
  const origin = await deps.originOf(module).catch(() => null)
  if (!origin) return false
  const control = new AbortController()
  const timer = setTimeout(() => control.abort(), VOUCH_MS)
  try {
    /* Not kept: asked once per pass, and a kept connection to an idle module wakes it ~75 times a minute, and this host too (oven-sh/bun#50825). */
    const response = await (deps.fetch ?? fetch)(`${origin}${SERVER_PASS_PATH}?pass=${encodeURIComponent(pass)}`, { signal: control.signal, keepalive: false })
    if (!response.ok) return false
    const said = serverPassResult.safeParse(await response.json())
    const minted = said.success && said.data.minted
    if (minted) deps.vouchedFor?.(module)
    return minted
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

function parseQuestion(text: string) {
  if (!text || text.length > BODY_MAX) return reply({ ok: false, error: 'A question is a JSON object: module, pass, project, method, params.' }, 400)
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return reply({ ok: false, error: 'A question is a JSON object: module, pass, project, method, params.' }, 400)
  }
  const before = beforeThePass(typeof raw === 'object' && raw !== null ? (raw as { method?: unknown }).method : undefined)
  if (before) return before
  const asked = serverAskSchema.safeParse(raw)
  if (!asked.success) {
    const issue = asked.error.issues[0]
    return reply({ ok: false, error: `Not a question this host takes: ${issue?.path.join('.') || 'body'} — ${issue?.message ?? 'malformed'}.` }, 400)
  }
  return asked.data
}

export function serverAskDesk(deps: ServerAskDeps) {
  const vouched = (module: string, pass: string) => vouchedBy(deps, module, pass)

  async function route(request: Request, url: URL): Promise<Response | null> {
    if (url.pathname !== SERVER_ASK_ROUTES.ask.path) return null
    if (request.method !== 'POST') return reply({ ok: false, error: `${SERVER_ASK_PATH} takes POST.` }, 405)
    const text = await request.text().catch(() => '')
    const asked = parseQuestion(text)
    if (asked instanceof Response) return asked
    const { module, pass, project, method, params } = asked
    /* Who asked, for the record of traffic; reading and noting traffic is not itself recorded (a loop). */
    const plumbing = method.startsWith('traffic.')
    tag(request, { by: module, via: 'server', reason: method, ...(plumbing ? { skip: true } : {}) })

    if (!(await deps.known(module))) return refused('module', SERVER_ASK_SAYS.module, 'unknown-module')
    /* First the pass: nothing about a module's grants or a project is said to a program that is not it. */
    if (!(await (plumbing ? untraced(() => vouched(module, pass)) : vouched(module, pass)))) return refused('pass', SERVER_ASK_SAYS.pass)
    let held = hold(method, (capability) => deps.may(module, capability))
    /* Judged on a reading the last sweep made: a module that just started may have asked before the
       host read what it declares (it was told "does not ask for" a capability its manifest names). */
    if (held.held && deps.reread && (await deps.reread(module).catch(() => false))) held = hold(method, (capability) => deps.may(module, capability))
    if (held.held) return refused('grant', held.why)
    if ('undeclared' in held) deps.undeclared?.(module, method, held.undeclared)
    /* Messages (protocol 2.41.0): the session, and so the project, is the one the token names. A
       token this host does not hold is refused as a project it does not hold: another host may. */
    if (method === 'messages.send' || method === 'messages.read' || method === 'messages.peek' || method === 'sessions.tools' || method === 'messages.notify' || method === 'messages.withdraw' || method === 'messages.notifySession') {
      if (!deps.messages) return reply({ ok: false, reason: 'failed', error: 'This host keeps no messages.' })
      const said = await deps.messages(module, method, params)
      if (said.ok) return reply({ ok: true, data: said.data })
      if ('refused' in said) return refused('project', said.error)
      return reply({ ok: false, reason: 'failed', error: said.error.slice(0, LIMITS.REASON) })
    }
    /* Protocol 2.75.0: a module's own news to the sessions at a place, in the project it names. */
    if (method === 'messages.tell') {
      if (!deps.messages) return reply({ ok: false, reason: 'failed', error: 'This host keeps no messages.' })
      const root = deps.projectAt(project ?? '')
      if (!root) return refused('project', SERVER_ASK_SAYS.project)
      const said = await deps.messages(module, method, params, root)
      if (said.ok) return reply({ ok: true, data: said.data })
      if ('refused' in said) return refused('project', said.error)
      return reply({ ok: false, reason: 'failed', error: said.error.slice(0, LIMITS.REASON) })
    }
    /* Protocol 2.114.0: the project's notice board. `notices.read` names no project: the token does. */
    if (method === 'notices.post' || method === 'notices.end' || method === 'notices.read') {
      if (!deps.notices) return reply({ ok: false, reason: 'failed', error: 'This host keeps no notice board.' })
      const root = method === 'notices.read' ? null : deps.projectAt(project ?? '')
      if (!root && method !== 'notices.read') return refused('project', SERVER_ASK_SAYS.project)
      const said = await deps.notices(module, method, params, root)
      if (said.ok) return reply({ ok: true, data: said.data })
      if ('refused' in said) return refused('project', said.error)
      return reply({ ok: false, reason: 'failed', error: said.error.slice(0, LIMITS.REASON) })
    }
    /* Protocol 2.85.0: the place a session is filed under, in the project the question names. */
    if (method === 'sessions.placeOf') {
      const root = deps.projectAt(project ?? '')
      if (!root) return refused('project', SERVER_ASK_SAYS.project)
      const asked = sessionsPlaceOfParams.safeParse(params)
      if (!asked.success) return reply({ ok: false, reason: 'failed', error: 'sessions.placeOf takes { session }: the session’s own id.' })
      const place = deps.placeOf ? await deps.placeOf(root, asked.data.session).catch(() => null) : null
      return reply({ ok: true, data: { place } })
    }
    const own = await ofTheHost(deps, module, method, params, project)
    if (own) return own
    /* A question about this computer names no project (protocol 2.20.0); the schema holds the rest to one. */
    /* `services.find` (protocol 2.81.0) names a project only to ask about a kehikko in it. */
    /* `content.changed` (protocol 2.179.0) names its project, unless it is a session's facts, which the token places. */
    const root = needsProject(method) || ((method === 'services.find' || method === 'content.changed') && project) ? deps.projectAt(project ?? '') : null
    if (needsProject(method) && !root) return refused('project', SERVER_ASK_SAYS.project)

    return answered(deps, { module, method, params, project: project ?? '', root })
  }

  /* `vouched`: also how `/host/news` (protocol 2.179.0) knows the module that opens a feed is the one serving there. */
  return { route, vouched }
}
