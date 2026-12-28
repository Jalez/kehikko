import { questionWake, wakeNames, type WakeLedger } from './questionWake.ts'
import type { DeliveryTicket, QuestionDelivery } from './questionDelivery.ts'
import { keyUsedSaid, type MessageKeys } from './messageKeys.ts'
import {
  AGENT_DELIVERY,
  NOT_PLACED_HEAD,
  PLACE_TOKEN_ARG,
  PLACE_TOKEN_LINE,
  adoptWays,
  agentDeliverResult,
  LIMITS,
  type MessageReadResult,
  messageReadResult,
  messageSendResult,
  messageTools,
  readMessagesText,
  sentText,
  serviceDescriptor,
  type MessageToolDefinition,
  type ServiceProvider,
} from 'kehikot-module-protocol'

import type { Here } from './doorPlaces.ts'
import type { messageDesk, MessageAsked } from './messageRoutes.ts'
import type { Reach } from './reach.ts'
import { sessionIdOf, type SessionKey } from './agentMessages.ts'
import { addressWords } from './addresses.ts'
import { unshownSaid } from './decisionAnswers.ts'
import { gather, knockBody, type Gathered, type Whom } from './knockWhom.ts'
import { OUTSIDE, OUTSIDE_LIMIT_SAID } from '../../src/shared/outside.ts'
import type { Project } from '../projects/projects.ts'

/**
 * Messages between agent sessions on the host's own door (protocol 2.95.0): `send_message` and
 * `read_messages`, once, for every agent conversation whatever program it runs in.
 *
 * The host keeps the messages (`messageRoutes.ts`); this is the door's half. The caller is the
 * conversation its place token names — on the door's URL, or passed once as `placeToken` and bound
 * to the connection (`doorToken` in `doorPlaces.ts`) — and the message is sent and read exactly as
 * that token's module would through its server: same desk, same stamp, same caps.
 *
 * A connection with no token messages too, once it named its place with `set_my_place` (#469), whatever
 * program and folder it runs in: as a conversation outside Kehikot (`outside` in `messageRoutes.ts`), with
 * only what its connection proves in the stamp, and reading only its own mail. A place Kehikot settled it
 * in is not one it named: what is on the person's screen never decides where a conversation's message goes.
 * Any other is told in words what works from where it runs: `set_my_place` first, since it works from any
 * folder, and each delivering module's own way (`agent.delivery`'s `adopt`) only with what it needs, a
 * conversation in a project's folder. The host names no module of its own.
 *
 * Delivery stays the module's: after a message is kept, the host knocks on each delivering module
 * with sessions in that project (`deliveryKnocker`), and the module hands its idle conversations what
 * waits for them.
 */

export const DOOR_MESSAGE_TOOLS = ['send_message', 'read_messages'] as const
export type DoorMessageTool = (typeof DOOR_MESSAGE_TOOLS)[number]

/**
 * `project` on the door's message and notice tools (#556), as every other tool of the door takes it: read
 * by the one reader (`projectArg` in `server/mcp/where.ts`), honoured, and said in every answer.
 */
export const DOOR_PROJECT_PROPERTY = {
  type: 'string',
  description:
    'Which project this is in: its folder (an absolute path), its name or its id, as read_canvas and my_place print them. '
    + 'Left out: this conversation’s own project. Every answer names the project it acted in.',
} as const

/** A tool's listing with `project` beside its own arguments. */
export function withProject<T extends { inputSchema: Record<string, unknown> }>(tool: T): T {
  const schema = tool.inputSchema as { properties?: Record<string, unknown> }
  return { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...(schema.properties ?? {}), project: DOOR_PROJECT_PROPERTY } } }
}

/** The tools as this door lists them: to every caller, whether or not it can use them yet. */
export function doorMessageTools(): MessageToolDefinition[] {
  /* `key` on `send_message` is the protocol's since 2.174.0 (#795): listed by `messageTools`, kept by `messageKeys.ts`. */
  return messageTools(false).map(withProject).map((tool) => (tool.name === 'send_message' ? { ...tool, description: `${tool.description} ${OUTSIDE_LIMIT_SAID}` } : tool))
}

export interface DoorMessageDeps {
  reportsRead?(project: number, reader: { module: string; session: string }, ids: number[]): void
  /** What each sender's message keys became (`messageKeys.ts`, #795). Absent: keys are not kept. */
  keys?: Pick<MessageKeys, 'sent' | 'keep'>
  /** The desk, as a module's server question reaches it (`messageRoutes.serverAnswer`). */
  serverAnswer(module: string, method: 'messages.send' | 'messages.read', params: Record<string, unknown>, into?: Project | null): Promise<MessageAsked>
  /** The modules providing `agent.delivery` that are in use here. */
  deliverers(): readonly ServiceProvider[]
  /** A conversation with no token that named its place (`messageDesk`'s). */
  outside: ReturnType<typeof messageDesk>['outside']
  /** Who a kept message is for and whether each was handed it (`messageDesk`'s). Absent: not said. */
  reach?: ReturnType<typeof messageDesk>['reach']
}

export const DOOR_MESSAGE_SAYS = {
  badKey: 'That placeToken is not a key this host holds for any conversation (made up, mistyped, or taken back when the conversation was disconnected), so nothing was sent or read.',
  leaveOut: 'Leave placeToken out to message as a conversation outside Kehikot.',
  onlyReads: 'That is a conversation outside Kehikot: it is told nothing when a message comes and sees this only when it calls read_messages on the same connection.',
} as const

/** A `to` whose place names a space and no epic gets the space's first id as its epic (protocol 2.92.0). */
function withEpicFromSpace(to: unknown): unknown {
  if (!to || typeof to !== 'object' || Array.isArray(to)) return to
  const place = (to as { place?: unknown }).place
  if (!place || typeof place !== 'object' || Array.isArray(place)) return to
  const { space, epic } = place as { space?: unknown; epic?: unknown }
  if (epic !== undefined || !Array.isArray(space) || typeof space[0] !== 'string') return to
  return { ...(to as Record<string, unknown>), place: { ...(place as Record<string, unknown>), epic: space[0] } }
}

/** What a caller with no key is refused: the messages (which a named place is enough for) or the notice board (which takes a key). */
export interface NotPlaced {
  tool: 'messages' | 'notices'
  /** It keeps a connection of this door's, so `set_my_place` can record a place for it. */
  connected: boolean
}

/**
 * What a tool of the conversation's own says to a caller with no key: why, and what works from where it
 * runs. A door cannot see the folder a conversation runs in, and a module's own command assigns nothing
 * outside a project's folder, so that way is said only with that condition and never alone.
 */
export function notPlacedAnswer(args: Record<string, unknown>, deliverers: readonly ServiceProvider[], of: NotPlaced): { text: string; failed: boolean } {
  const ways = adoptWays(deliverers.flatMap((one) => {
    const descriptor = serviceDescriptor(AGENT_DELIVERY, one.descriptor)
    return descriptor ? [descriptor] : []
  }))
  const bad = typeof args[PLACE_TOKEN_ARG] === 'string' ? `${DOOR_MESSAGE_SAYS.badKey} ` : ''
  const key = `If Kehikot already gave it a key (“${PLACE_TOKEN_LINE} …”), call again with ${PLACE_TOKEN_ARG} set to that key.`
  const asSession =
    `${of.connected && of.tool === 'messages' ? 'To be a session of the project instead, one that is told its messages' : 'To become one'}, in a conversation that runs in the folder of a project in Kehikot (in any other folder this assigns nothing): `
    + (ways.length ? ways.join(' ') : 'place it with its agent module’s command, the one that assigns a conversation to the kehikko on screen, or start it from that module’s container.')
  const place = 'call set_my_place with project (a project’s folder, name or id) and a space of it, or epic: null for the whole project'
  const here = of.tool === 'messages'
    ? of.connected
      ? `From any folder: ${place}. Then call this again: send_message sends from there, and read_messages reads what is sent back to this conversation. A place Kehikot set by itself is not enough.`
      : 'This client keeps no connection of this door (Mcp-Session-Id), so set_my_place can record no place for it either: connect to the door again, and if that does not help, use a client that keeps it.'
    : of.connected
      ? `Only a session posts, ends and reads notices. From any folder you can tell a project’s sessions something once: ${place}, then send_message.`
      : 'Only a session posts, ends and reads notices.'
  return { text: `${bad}${NOT_PLACED_HEAD}, so nothing was ${of.tool === 'messages' ? 'sent or read' : 'posted, ended or read'}. ${here} ${asSession} ${key}`, failed: true }
}

/** Answer one of the door's message tools for the conversation `here` is. */
export async function answerDoorMessage(
  name: DoorMessageTool,
  args: Record<string, unknown>,
  here: Here | null | undefined,
  deps: DoorMessageDeps,
  /** The connection the call came on (`Mcp-Session-Id`), for a conversation with no token. */
  session: string | null = null,
  /** The project `project` named (#556); null: the conversation's own. */
  into: Project | null = null,
): Promise<{ text: string; failed: boolean }> {
  const params: Record<string, unknown> = {}
  if (name === 'send_message') {
    params.body = args.body
    if (args.to !== undefined) params.to = withEpicFromSpace(args.to)
  }
  for (const key of PASSED[name]) if (args[key] !== undefined) params[key] = args[key]
  if (!here || here.via !== 'token' || !here.token || !here.module) return answerOutside(name, args, params, here, deps, session, into)
  const project = into ?? here.project
  const me = { module: here.module, session: sessionIdOf(here.conversation, here.token) }
  if (name === 'send_message') {
    /* Sent already with this key (#795): said, never sent twice. The sender is the conversation, by its module and session. */
    const sender = `${me.module}\n${me.session}`
    const was = deps.keys?.sent(project.id, sender, args.key) ?? null
    if (was !== null) return { text: `${keyUsedSaid(was)} In ${project.name}.`, failed: false }
    const sent = await deps.serverAnswer(here.module, 'messages.send', { ...params, token: here.token }, into)
    const id = sent.ok ? messageSendResult.safeParse(sent.data).data?.id : null
    if (id) deps.keys?.keep(project.id, sender, args.key, id)
    return reached(sentAnswer(sent, params.to), sent, project, me, deps)
  }
  const read = await deps.serverAnswer(here.module, 'messages.read', { ...params, token: here.token }, into)
  if (!read.ok) return { text: `Could not read messages: ${read.error}`, failed: true }
  const result = messageReadResult.parse(read.data)
  // This tool returns the reports to the conversation. A provider's own peek still marks nothing.
  const reports = result.messages.filter(m => m.kind === 'report' && (m.from.module !== me.module || m.from.session !== me.session))
  if (reports.length) deps.reportsRead?.(project.id, me, reports.map(m => m.id))
  return { text: [readMessagesText(result), `In ${project.name}.`, ...deliveryLines(result, project, me, deps)].join('\n'), failed: false }
}

/** How long ago a reached message was sent, in ms, at `now`. */
const waitedOf = (reach: Pick<Reach, 'at'>, now: number): number => Math.max(0, now - (Date.parse(reach.at) || now))

/**
 * The words for one session a message is for: its address, and whether it was handed it or when it will be — and for
 * one waiting at the person's decision, whether it was woken for it (#694, `decisionSaid`), or one unshown past UNSHOWN_TELL_MS (#965, `unshownSaid`).
 */
function sessionSaid(one: Reach['sessions'][number], waitedMs: number): string {
  if (one.claim && !one.shown) return addressWords(one)+' — provider '+one.claim+', turn and acknowledgement unconfirmed'
  const state = one.shown
    ? 'shown it'
    : unshownSaid(one, waitedMs) ?? (one.working === true
      ? 'not shown it yet: it is in a turn now and is shown it at its next tool call'
      : one.working === false
        ? 'not shown it yet: it is not in a turn now, so it is shown it when its next turn starts (or when its module wakes it for this)'
        : 'not shown it yet: it is shown it at its next tool call or turn')
  return `${addressWords(one)} — ${state}`
}

/**
 * Who a kept message reached (#557): the project it is in, each session of it the message is for that was
 * heard from lately, whether each was handed it, and when the others will be. A message for nobody heard
 * from says so: it waits, and nobody has it yet.
 */
export function reachWords(reach: Reach, said = false, now = Date.now()): string {
  /* `said`: the answer named the project already. */
  const where = said ? '' : `In ${reach.project.name} (${reach.project.path}).`
  const { sessions } = reach
  if (!sessions.length) {
    return `${where}${where ? ' ' : ''}No session it is for was heard from there in the last ${Math.round(LIMITS.MESSAGES_UNREAD_MS / 3_600_000)} hours, so nobody has it yet: it waits for one to read its messages.`
  }
  const shown = sessions.filter((one) => one.shown).length
  const head = sessions.length === 1 ? 'To 1 session' : `To ${sessions.length} sessions (${shown} shown it so far)`
  const listed = sessions.slice(0, REACH_LISTED).map((one) => sessionSaid(one, waitedOf(reach, now)))
  const more = sessions.length > REACH_LISTED ? [`and ${sessions.length - REACH_LISTED} more`] : []
  return `${where}${where ? ' ' : ''}${head}: ${[...listed, ...more].join('; ')}. read_messages says later whether each was shown it.`
}

/** How many sessions an answer names one by one. */
const REACH_LISTED = 8

/** Who a sent message reached, in words, or null when it was not sent or is not said. */
function reachOf(sent: MessageAsked, project: Project, me: SessionKey, deps: DoorMessageDeps, said = false): string | null {
  if (!sent.ok) return null
  const result = messageSendResult.parse(sent.data)
  if (result.outcome !== 'sent' || result.id === null || result.id === undefined) return null
  const reach = deps.reach?.(project, result.id, me)
  return reach ? reachWords(reach, said) : null
}

/** A send's answer with who it reached, when it was sent. */
function reached(said: { text: string; failed: boolean }, sent: MessageAsked, project: Project, me: SessionKey, deps: DoorMessageDeps): { text: string; failed: boolean } {
  if (said.failed) return said
  const reach = reachOf(sent, project, me, deps)
  return reach ? { text: `${said.text} ${reach}`, failed: false } : said
}

/** For each message this conversation sent among those read, who was shown it (#557). */
function deliveryLines(read: MessageReadResult, project: Project, me: SessionKey, deps: DoorMessageDeps): string[] {
  if (!deps.reach) return []
  const own = read.messages.filter((one) => one.from.module === me.module && one.from.session === me.session)
  if (!own.length) return []
  const lines = own.flatMap((one) => {
    const reach = deps.reach!(project, one.id, me)
    if (!reach) return []
    if (reach.questionStatus) return [`- #${one.id}: ${reach.questionStatus}`]
    if (!reach.sessions.length && one.kind === 'question' && one.to.session) return [`- #${one.id}: Original recipient unavailable. Check the original conversation.`]
    if (!reach.sessions.length) return [`- #${one.id}: nobody it is for was heard from lately; nobody has it yet.`]
    const shown = reach.sessions.filter((s) => s.shown).length
    return [`- #${one.id}: shown to ${shown} of ${reach.sessions.length}. ${reach.sessions.slice(0, REACH_LISTED).map((s) => sessionSaid(s, waitedOf(reach, Date.now()))).join('; ')}`]
  })
  return lines.length ? ['What this conversation sent, and who was shown it:', ...lines] : []
}

/** The arguments passed on as they came; every other one (a sender, a session, a person) is dropped. */
const PASSED = {
  send_message: ['thread', 'kind', 'choices', 'replyTo'],
  read_messages: ['unread', 'since', 'thread', 'limit'],
} as const satisfies Record<DoorMessageTool, readonly string[]>

function sentAnswer(sent: MessageAsked, to: unknown): { text: string; failed: boolean } {
  if (!sent.ok) return { text: `Not sent: ${sent.error}`, failed: true }
  const result = messageSendResult.parse(sent.data)
  const outside = (to as { session?: { module?: unknown } } | undefined)?.session?.module === OUTSIDE.module
  return { text: `${sentText(result)}${result.outcome === 'sent' && outside ? ` ${DOOR_MESSAGE_SAYS.onlyReads}` : ''}`, failed: result.outcome !== 'sent' }
}

/** A conversation with no token: as one outside Kehikot when it named its place, else refused in words. */
async function answerOutside(
  name: DoorMessageTool,
  args: Record<string, unknown>,
  params: Record<string, unknown>,
  here: Here | null | undefined,
  deps: DoorMessageDeps,
  session: string | null,
  into: Project | null = null,
): Promise<{ text: string; failed: boolean }> {
  const refused = () => notPlacedAnswer(args, deps.deliverers(), { tool: 'messages', connected: session !== null })
  const address = deps.outside.address(here, session)
  /* A key that is none says it is somebody: never sent on as nobody in particular. */
  if (typeof args[PLACE_TOKEN_ARG] === 'string') return address ? { text: `${DOOR_MESSAGE_SAYS.badKey} ${DOOR_MESSAGE_SAYS.leaveOut}`, failed: true } : refused()
  if (!here || !session || !address) return refused()
  const project = into ?? here.project
  const me = { module: OUTSIDE.module, session: address }
  if (name === 'send_message') {
    const sent = await deps.outside.send(here, session, params, into)
    const said = sentAnswer(sent, params.to)
    if (said.failed) return said
    const reach = reachOf(sent, project, me, deps, true)
    return { text: `${said.text} In ${project.name}, as a conversation outside Kehikot${into ? '' : ' at the place it named'}. An answer comes to ${JSON.stringify(me)}; nothing tells this conversation, so call read_messages${into ? ` with project: ${JSON.stringify(project.name)}` : ''} to look, on this connection${into ? '' : ` and while its place is in ${project.name}`}.${reach ? ` ${reach}` : ''}`, failed: false }
  }
  const { asked, elsewhere } = deps.outside.read(here, session, params, into)
  if (!asked.ok) return { text: `Could not read messages: ${asked.error}`, failed: true }
  const result = messageReadResult.parse(asked.data)
  const waits = elsewhere.map((one) => `${one.unread} unread in ${one.project}: read_messages with project: ${JSON.stringify(one.project)} reads ${one.unread === 1 ? 'it' : 'them'}.`)
  return { text: [readMessagesText(result), `In ${project.name}, only what was sent to this conversation’s own address and what it sent.`, ...deliveryLines(result, project, me, deps), ...waits].join('\n'), failed: false }
}



export interface KnockerDeps {
  tracking?: QuestionDelivery
  ledger?: WakeLedger
  aliases?(to: Whom): readonly Whom[]

  /** The modules providing `agent.delivery` that are in use here. */
  deliverers(): readonly ServiceProvider[]
  /** The modules that issued tokens in a project (by its id), most recent first. */
  issuersIn(project: number): readonly string[]
  /** The project's folder, by id. */
  pathOf(project: number): string | null
  /** A module's registered origin. */
  originOf(module: string): Promise<string | null>
  /** Whether a module says the notice board to its sessions (it asked for one): only such a one is knocked on for it. Absent: none. */
  saysNotices?(module: string): boolean
  fetch?: typeof fetch
  now?: () => number
  setTimer?: (run: () => void, ms: number) => unknown
  log?: (line: string) => void
}

/** How often a project's delivering modules are knocked on at most, in ms. */
export const KNOCK_EVERY_MS = 1000

function scheduleRetries(pending: Set<DeliveryTicket>, tracking: KnockerDeps['tracking'], recovery: boolean, recover: (project: number) => void) {
  for (const t of pending) {
    if (t.retry) {
      if (recovery) tracking?.set(t, 'provider still unavailable')
    } else if (tracking?.set(t, 'retry scheduled')) recover(t.project)
  }
}

/**
 * The knock on `agent.delivery`'s `deliver` route after a message is kept in a project: each module
 * that delivers and issued tokens there is told `{ project }`, at most once a second per project
 * (what comes faster is one knock at the second's end). The module asks the host what each of its
 * sessions may read, so a knock grants nothing and names no message.
 *
 * Protocol 2.114.0: a change of the project's notice board knocks with `notices: true`, on the modules
 * that say the board to their sessions (`saysNotices`) and on no other.
 */
export function deliveryKnocker(deps: KnockerDeps) {
  const now = deps.now ?? Date.now
  const setTimer = deps.setTimer ?? ((run, ms) => setTimeout(run, ms))
  const wakeSession = targetedWake.bind(null, deps)
  const checkQuestions = deps.ledger ? questionWake(deps.ledger, wakeSession, now, setTimer) : undefined
  const last = new Map<number, number>()
  const held = new Set<number>()
  /* What the next knock is about: messages (for whom, `knockWhom.ts`), the notice board, or both. */
  const about = new Map<number, { messages: boolean; notices: boolean; whom: Gathered }>()

  const waiting = new Map<number, DeliveryTicket[]>()
  const timers = new Set<number>()
  function recover(project: number) {
    if (timers.has(project)) return
    timers.add(project)
    setTimer(() => {
      timers.delete(project)
      if (!deps.tracking?.retries(project).length) return
      if (held.has(project) || now() - (last.get(project) ?? -Infinity) < KNOCK_EVERY_MS) return recover(project)
      void send(project, true)
    }, 5000)
  }
  async function send(project: number, recovery = false): Promise<number> {
    last.set(project, now())
    const news = about.get(project) ?? { messages: !recovery, notices: false, whom: recovery ? new Map() : null }
    const tickets = waiting.get(project) ?? []
    waiting.delete(project)
    const tracking = deps.tracking
    const retries = tracking?.retries(project) ?? []
    const pending = new Set([...tickets, ...retries])
    about.delete(project)
    const path = deps.pathOf(project)
    if (!path) {
      for (const t of pending) tracking?.set(t, 'project unavailable')
      return 0
    }
    const knocked = await dispatch(deps, project, path, news, pending)
    scheduleRetries(pending, tracking, recovery, recover)
    if (knocked && (tickets.length || retries.length)) checkQuestions?.(project)
    return knocked
  }

  return {
    /**
     * Messages (or, with `notices`, the notice board) changed in this project: knock now, or once when the second is
     * up. `whom`: the only modules (and sessions) messages are for (`whomFor`); absent, every one; `[]`, none.
     */
    recover,
    knock(project: number, what: 'messages' | 'notices' = 'messages', whom?: readonly Whom[], id?: number): void {
      const t = id && deps.tracking?.record(project, id)
      if (t) waiting.set(project, [...(waiting.get(project) ?? []), t])
      const was = about.get(project) ?? { messages: false, notices: false, whom: new Map() }
      if (what === 'messages' && whom?.length === 0) {
        if (!was.messages && !was.notices) return
      } else if (what === 'messages') {
        was.messages = true
        was.whom = gather(was.whom, whom)
      } else was.notices = true
      about.set(project, was)
      const since = now() - (last.get(project) ?? -Infinity)
      if (since >= KNOCK_EVERY_MS) {
        void send(project)
        return
      }
      if (held.has(project)) return
      held.add(project)
      setTimer(() => {
        held.delete(project)
        if (about.has(project)) void send(project)
      }, KNOCK_EVERY_MS - since)
    },
    wakeSession,
    checkQuestions,
    /** For tests: knock at once and say on how many modules. */
    send,
  }
}

function targetedWake(deps: KnockerDeps, project: number, to: DeliveryTicket['to']) {
  if (!to.session) return
  const path = deps.pathOf(project)
  if (!path) return
  // Keep this separate from ordinary batches, which may widen to all sessions.
  const whom = wakeNames(to, deps.aliases?.(to) ?? [], LIMITS.SESSION_MODULES)
  void dispatch(deps, project, path, { messages: true, notices: false, whom, single: true }, new Set())
}

async function dispatch(
  deps: KnockerDeps,
  project: number,
  path: string,
  news: { messages: boolean; notices: boolean; whom: Gathered; single?: boolean },
  pending: Set<DeliveryTicket>,
) {
  const { tracking } = deps
  const issuers = new Set(deps.issuersIn(project))
  let knocked = 0
  for (const provider of deps.deliverers()) {
    if (!issuers.has(provider.module)) continue
    const notices = news.notices && (deps.saysNotices?.(provider.module) ?? false)
    /* Messages for some modules' sessions only, naming them (`knockBody`): the others have nothing new to read. */
    const ordinary = knockBody(path, notices, news.messages, news.whom, provider.module)
    const batch = [...pending].filter((t) => t.to.module === provider.module)
    if (!ordinary && !batch.length) continue
    const descriptor = serviceDescriptor(AGENT_DELIVERY, provider.descriptor)
    const origin = descriptor ? await deps.originOf(provider.module).catch(() => null) : null
    if (!descriptor || !origin) continue
    const { body, sent } = targets(deps, ordinary, path, batch, pending)
    if (!body) continue
    try {
      const response = await (deps.fetch ?? fetch)(new URL(descriptor.deliver, origin), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(3000),
      })
      const result = response.ok && agentDeliverResult.safeParse(await response.json().catch(() => null))
      if (result && result.success) {
        knocked++
        for (const t of sent) tracking?.set(t, 'knock accepted (batch: ' + result.data.outcome + ')', 'dispatch uncertain')
      }
    } catch (error) {
      deps.log?.(`delivery knock on ${provider.module} failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (news.single) break
  }
  return knocked
}
function targets(deps: KnockerDeps, ordinary: ReturnType<typeof knockBody>, path: string, batch: DeliveryTicket[], pending: Set<DeliveryTicket>) {
  const { tracking } = deps
  const sent: DeliveryTicket[] = []
  let whom = new Set(ordinary?.sessions ?? [])
  for (const t of batch) {
    pending.delete(t)
    if (t.retry && !tracking?.allowed(t)) continue
    if (t.retry && (!ordinary || ordinary.sessions)) {
      const names = new Set(whom)
      for (const name of deps.aliases?.(t.to) ?? [t.to]) if (name.session) names.add(name.session)
      if (names.size > LIMITS.SESSION_MODULES) {
        tracking?.set(t, 'retry exceeds session limit')
        continue
      }
      whom = names
    }
    if (tracking?.set(t, 'dispatch uncertain')) sent.push(t)
  }
  if (!ordinary && !sent.length) return { body: null, sent }
  const body = ordinary && !ordinary.sessions ? ordinary : { ...ordinary, project: path, sessions: [...whom] }
  return { body, sent }
}
