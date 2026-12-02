import {
  AGENT_TASKS,
  LIMITS,
  SERVICE_CALL_SAYS,
  agentTaskStartResult,
  callDeclined,
  callUnavailable,
  conversationPlaceSchema,
  readServiceCall,
  serviceDescriptor,
  serviceRequest,
  type ActivityItem,
  type ConversationPlace,
  type ServiceAsker,
  type ServiceProvider,
  type ServicesCallResult,
  type TasksReportParams,
} from 'kehikot-module-protocol'
import { mintServerPass, relayServiceCall, type Relayed } from 'kehikot-module-protocol/serve'

import { hold } from '../../src/shared/grants.ts'
import {
  START_LIMITS,
  START_SAYS,
  STARTS_LISTED_MS,
  runsIn,
  startDetail,
  startItemId,
  startLabel,
  type StartOffer,
  type StartState,
  type StartsRule,
} from '../../src/shared/serviceCalls.ts'
import { because } from '../base/traffic.ts'
import { sessionIdOf } from '../messages/agentMessages.ts'
import type { Here } from '../messages/doorPlaces.ts'
import { phaseOf, type AgentStarts, type Seen, type StartRow } from './agentStarts.ts'
import { ANSWER_WITHIN_MS } from './adoptTasks.ts'
import type { AtWork } from './atWork.ts'

/**
 * A module's call of another module's service, relayed by this host (`services.call`, protocol 2.116.0).
 * How a call is read, what is open and what only the host says is the protocol's (`readServiceCall`,
 * `SERVICE_OPS`); the relaying is its `relayServiceCall`, as this host's own (`vouchHost`), within its
 * bounds. What is here is this host's: who the provider is, where it is filed and works, the person's
 * yes, and the limits. One operation is open, `agent.tasks.start`. No module is named, and the caller
 * never learns which one answered.
 *
 * ## The agent is the kehikko's
 *
 * `taskAgentFor`, through `Adoption.taskAgent`: the kehikko's primary agent, or its only one — the same
 * choice Adopt makes, never a second one. One that is not running is brought up (`wakeForTask`). Two that
 * can and none primary: the person is shown the cubes; a conversation is told to ask the person.
 *
 * ## From a page: the person's press, and then the host's dialog, every time
 *
 * The page holds the press (`src/host/serviceCalls.ts`) and asks what it would show (`offer`); Start in
 * the dialog is `start`. Both are reached on routes that are the page's alone (`SERVICE_CALL_ROUTES`), and
 * no MCP tool reaches either. What the dialog showed is what is sent: both read the body with the same
 * reader. The same title and brief within ten minutes is the same start, however often it is pressed.
 *
 * ## From a module's server: for a conversation, within limits, with no dialog
 *
 * `server` answers one only for the conversation a place token names. The project, the place and who
 * asked are that conversation's, whatever the call says. The limits (`START_LIMITS`, and the person's two
 * numbers, `STARTS_MOST`) are counted from the rows of `agent_starts`, so a restart forgets none of them, and
 * the person's rule (Settings › Conversations, where the numbers are) turns it off. Each leaves a line in the Inbox (`kehikko.starts`).
 *
 * What a place token proves, and does not: it names one conversation's record, and the module that issued
 * it vouches for that record at its registered address. It is not a credential. Every module whose door a
 * conversation called holds its token, and may call as that conversation at any time; and a module that
 * runs conversations can say it has ones it does not. So the limits are counted per PROJECT, not per
 * conversation or module: a module's server that forges everything it can still starts at most as many at
 * work and an hour there as the person said, each one said in the Inbox, with an agent the person chose, and none at
 * all when the person says Never. A program on this computer that does as it likes is not held by this.
 */

export interface ServiceCallDeps {
  starts: AgentStarts
  known(module: string): boolean
  may(module: string, capability: string): boolean
  nameOf(module: string): string
  /** The folder of a project work can be started in: one of the person's, there, and picked. Null otherwise. */
  pathOf(project: number): string | null
  kehikkoAt(project: number, key: string | null): { id: number; key: string; name: string } | null
  /** Which agent does it on a kehikko (`Adoption.taskAgent`). */
  taskAgent(project: number, root: string, kehikko: string | null): { agent: Agent | null; choose: Agent[]; update: Agent[]; placed: boolean } | null
  providers(service: string, root: string): ServiceProvider[]
  originOf(module: string): Promise<string | null>
  /** Bring a module up that is not running (`agentWake.ts`), for at most so long. */
  wake(module: string, within?: number): Promise<{ ok: true } | { ok: false; why: string }>
  /** The place behind a token, as its module's record says now. */
  resolve(token: string): Promise<{ here: Here | null }>
  /** A project's id that travels, by this host's. */
  uidOf(project: number): string | null
  /** The person's rule for agents starting agents. */
  rule(): StartsRule
  /** Whether a conversation is at work now (`atWork.ts`). */
  atWork(one: { module: string; token: string; project: string }): Promise<AtWork>
  /** The whole list of what conversations started in a project: the host's own Inbox list. */
  list(project: number, items: ActivityItem[]): void
  /** A start of the person's failed with the dialog answered already: said in their Inbox. */
  failed(row: StartRow, why: string): void
  /** Something about a project's starts changed: every page reads again. */
  news(project: number): void
  fetch?: typeof fetch
}

interface Agent {
  module: string
  name: string
}

/** Where the person stands, as the page says it. */
export interface PageStanding {
  epic: string | null
  parts: readonly string[]
  space?: readonly string[]
}

export interface PageCall {
  module: string
  project: number
  kehikko: string | null
  /** The `services.call` params, as the module sent them. */
  params: unknown
}

type Call = Extract<ReturnType<typeof readServiceCall>, { ok: true }>
interface StartBody {
  title: string
  brief: string
}

/** How long a module's server waits here for an agent that is not running to come up: what is left of its own wait is the relay's. */
export const WAKE_FOR_CONVERSATION_MS = 3000
/** How many started conversations are asked about at once: at 60 an hour a project may have had 1440 of them in a day. */
export const ASKED_AT_ONCE = 64
/** How many starts whose conversation is not known are looked for when a conversation may be one of them: the newest. The rest stay a doubt. */
const LOOKED_FOR = 8

/** The only operation this host knows how to relay: one the protocol opens later is not relayed by this one. */
const isStart = (call: Call): boolean => call.service === AGENT_TASKS && call.op === 'start'
const bodyOf = (call: Call): StartBody => call.body as unknown as StartBody

export class ServiceCalls {
  constructor(private readonly deps: ServiceCallDeps) {}

  /* ---- from a page ---- */

  /** A page's call, read again here: the capability, the operation and the body. */
  #pageCall(ask: PageCall): { ok: true; call: Call; root: string } | { ok: false; result: ServicesCallResult } {
    const no = (why: string) => ({ ok: false as const, result: callDeclined(why) })
    if (!this.deps.known(ask.module)) return no(START_SAYS.noModule)
    const held = hold('services.call', (capability) => this.deps.may(ask.module, capability))
    if (held.held) return no(held.why)
    const call = readServiceCall(ask.params, { kind: 'page', pressed: true })
    if (!call.ok) return call
    if (!isStart(call)) return { ok: false, result: callUnavailable(SERVICE_CALL_SAYS.none) }
    const root = this.deps.pathOf(ask.project)
    return root ? { ok: true, call, root } : no(START_SAYS.noProject)
  }

  /** What the dialog shows for a page's call, or what the call is answered with instead. Starts nothing. */
  offer(ask: PageCall): { offer: StartOffer } | { result: ServicesCallResult } {
    const read = this.#pageCall(ask)
    if (!read.ok) return { result: read.result }
    const { title, brief } = bodyOf(read.call)
    const at = this.deps.kehikkoAt(ask.project, ask.kehikko)
    const picked = this.deps.taskAgent(ask.project, read.root, at?.key ?? null)
    const runs = runsIn(read.root)
    const had = this.deps.starts.same(ask.project, title, brief)
    return {
      offer: {
        from: { module: ask.module, name: this.deps.nameOf(ask.module) },
        service: read.call.service,
        op: read.call.op,
        title,
        brief,
        agent: picked?.agent ?? null,
        choose: (picked?.choose ?? []).slice(0, LIMITS.SERVICE_PROVIDERS),
        update: (picked?.update ?? []).slice(0, LIMITS.SERVICE_PROVIDERS),
        placed: picked?.placed ?? false,
        at,
        folder: runs.folder,
        runs: runs.said,
        had: had ? this.#state(had) : null,
      },
    }
  }

  /**
   * The person pressed Start in the dialog: started with the agent it named (one it offered), at their
   * own place. Answers within `ANSWER_WITHIN_MS` with how far it got; the rest is news.
   */
  async start(ask: PageCall & { from: PageStanding; agent: string | null; again: boolean }): Promise<StartState> {
    const failed = (why: string): StartState => ({ id: 0, agent: { module: ask.agent ?? '', name: ask.agent ? this.deps.nameOf(ask.agent) : '' }, title: '', phase: 'failed', why, where: null, session: null, at: this.deps.starts.now() })
    const read = this.#pageCall(ask)
    if (!read.ok) return failed(read.result.why)
    const at = this.deps.kehikkoAt(ask.project, ask.kehikko)
    const picked = this.deps.taskAgent(ask.project, read.root, at?.key ?? null)
    const offered = [...(picked?.agent ? [picked.agent] : []), ...(picked?.choose ?? [])]
    const agent = ask.agent ? offered.find((one) => one.module === ask.agent) : picked?.agent
    if (!agent) return failed(offered.length ? `${ask.agent ? this.deps.nameOf(ask.agent) : 'No agent'} cannot start it on this kehikko now. Open it again to choose another.` : START_SAYS.noAgent)
    const { title, brief } = bodyOf(read.call)
    const place: ConversationPlace | null = at ? { epic: ask.from.epic, parts: [...ask.from.parts], kehikko: at.key, ...(ask.from.epic && ask.from.space?.length ? { space: [...ask.from.space] } : {}) } : null
    const { row, made } = this.deps.starts.byPerson({ project: ask.project, module: ask.module, asker: null, agent, title, brief, place, folder: runsIn(read.root).folder }, ask.again)
    if (!made) return this.#state(row)
    let told = false
    const run = this.#run(row, read.call, { module: ask.module }).then(() => {
      const now = this.deps.starts.get(row.id)
      if (told && now?.outcome === 'failed') this.deps.failed(now, now.why)
      this.deps.news(row.project)
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([run, new Promise<void>((done) => (timer = setTimeout(done, ANSWER_WITHIN_MS)))])
    clearTimeout(timer)
    told = true
    return this.#state(this.deps.starts.get(row.id) ?? row)
  }

  /** One start as it stands. */
  state(project: number, id: number): StartState | null {
    const row = this.deps.starts.get(id)
    return row && row.project === project ? this.#state(row) : null
  }

  #state(row: StartRow): StartState {
    const at = row.place?.kehikko ? this.deps.kehikkoAt(row.project, row.place.kehikko) : null
    return { id: row.id, agent: row.agent, title: row.title, ...phaseOf(row, this.deps.starts.now()), where: at?.name ?? null, session: row.conversation ?? row.handle, at: row.at }
  }

  /* ---- from a module's server ---- */

  /** A module's server calls, for the conversation its token names. `asked`: the project the question names, when it does. */
  async server(module: string, raw: unknown, asked: { named: boolean; project: string | null }): Promise<ServicesCallResult> {
    const token = raw && typeof raw === 'object' ? (raw as { token?: unknown }).token : undefined
    const found = typeof token === 'string' ? await this.deps.resolve(token).catch(() => ({ here: null })) : { here: null }
    const here = found.here?.via === 'token' && found.here.module ? found.here : null
    const call = readServiceCall(raw, { kind: 'server', placed: here !== null })
    if (!call.ok) return call.result
    const by = here!
    if (asked.named && asked.project !== by.project.path) return callDeclined(START_SAYS.elsewhere)
    if (!by.conversation) return callDeclined(START_SAYS.unnamed)
    if (!isStart(call)) return callUnavailable(SERVICE_CALL_SAYS.none)
    const who = { module: by.module!, conversation: by.conversation, token: token as string }
    const refused = await this.#mayAsk(who)
    if (refused) return callDeclined(refused)
    const root = this.deps.pathOf(by.project.id)
    if (!root) return callDeclined(START_SAYS.noProject)
    const picked = this.deps.taskAgent(by.project.id, root, this.deps.kehikkoAt(by.project.id, by.key)?.key ?? null)
    if (!picked?.agent) return picked?.choose.length ? callDeclined(START_SAYS.choose) : callUnavailable(START_SAYS.noAgent)
    const { title, brief } = bodyOf(call)
    const asker = { module: who.module, session: sessionIdOf(who.conversation, who.token) }
    const atWork = await this.#atWork(by.project.id, root)
    /* The person may have said Never while they were asked about. */
    if (this.deps.rule() === 'never') return callDeclined(START_SAYS.never)
    const claimed = this.deps.starts.byConversation(
      { project: by.project.id, module, asker, agent: picked.agent, title, brief, place: placeOf(by), folder: runsIn(root).folder },
      atWork,
    )
    if (!claimed.ok) return callDeclined(claimed.why)
    const result = await this.#run(claimed.row, call, { module, session: asker.session }, WAKE_FOR_CONVERSATION_MS)
    this.#tell(by.project.id)
    this.deps.news(by.project.id)
    return result
  }

  /**
   * Why a conversation may start none at all, or null: the person's rule, and that it was started itself.
   * When it may be one whose conversation is not known, that one is looked for first: found, it is known
   * by its token, and no longer a doubt about another.
   */
  async #mayAsk(who: Seen): Promise<string | null> {
    const { starts } = this.deps
    if (this.deps.rule() === 'never') return START_SAYS.never
    if (starts.wasStarted(who) === 'perhaps') await Promise.all(starts.inDoubt(who).slice(0, LOOKED_FOR).map((row) => this.#find(row)))
    const was = starts.wasStarted(who)
    return was === 'yes' ? START_SAYS.depth : was === 'perhaps' ? START_SAYS.perhapsDepth : null
  }

  /**
   * Which of the conversations started in a project are at work, each asked of its module now; one nothing
   * says it of is taken to be. The newest are asked first, so many at once, and no more once there is no
   * room for another: the ones left count as at work, which changes nothing then.
   */
  async #atWork(project: number, root: string): Promise<ReadonlyMap<number, boolean>> {
    const rows = this.deps.starts.maybeAtWork(project).reverse()
    const most = this.deps.starts.most().running
    const working = async (row: StartRow, token: string) => (await this.deps.atWork({ module: row.agent.module, token, project: root })) !== 'no'
    const ask = async (row: StartRow): Promise<[number, boolean]> => {
      const { phase } = phaseOf(row, this.deps.starts.now())
      if (phase === 'starting') return [row.id, true]
      const token = row.token ?? (await this.#find(row))
      /* Its module said it failed, and it may run on all the same: as whichever it may be does. None: it is not there. */
      if (phase === 'failed' && token === null) {
        const maybe = await Promise.all(this.#tokens(row, true).map((one) => working(row, one)))
        return [row.id, maybe.includes(true)]
      }
      /* Never said to have started, and found nowhere: it holds its place for an hour, not for the day. */
      if (token === null && phase === 'unknown') return [row.id, this.deps.starts.now() - row.at <= START_LIMITS.hourMs]
      return [row.id, token === null || (await working(row, token))]
    }
    const found = new Map<number, boolean>()
    const full = () => [...found.values()].filter(Boolean).length >= most
    for (let from = 0; from < rows.length && !full(); from += ASKED_AT_ONCE) {
      for (const [id, working] of await Promise.all(rows.slice(from, from + ASKED_AT_ONCE).map(ask))) found.set(id, working)
    }
    return found
  }

  /** The token of a conversation that was started: one its module issued since, whose record is about it. Kept. */
  async #find(row: StartRow): Promise<string | null> {
    /* Nothing was said to know it by. */
    if (row.handle === null && row.conversation === null) return null
    const said = await Promise.all(this.#tokens(row).map(async (token) => ({ token, here: (await this.deps.resolve(token).catch(() => ({ here: null }))).here })))
    const one = said.find(({ here }) => here?.via === 'token' && here.conversation && (here.conversation === row.conversation || here.conversation === row.handle))
    if (one) this.deps.starts.bound(row.id, one.token)
    return one?.token ?? null
  }

  #tokens(row: StartRow, whileIt = false): string[] {
    const uid = this.deps.uidOf(row.project)
    return uid ? this.deps.starts.tokensSince(uid, row, whileIt) : []
  }

  /* ---- the relay, and what comes of it ---- */

  /** The agent brought up when it is not running, and the call handed to it as this host's own. Its row says what came of it. */
  async #run(row: StartRow, call: Call, asker: ServiceAsker, wakeMs?: number): Promise<ServicesCallResult> {
    try {
      return await this.#relay(row, call, asker, wakeMs)
    } catch (error) {
      this.deps.starts.ended(row.id, 'unknown', `${row.agent.name} could not be asked: ${error instanceof Error ? error.message : String(error)}.`.slice(0, LIMITS.REASON))
      return callUnavailable(SERVICE_CALL_SAYS.silent)
    }
  }

  async #relay(row: StartRow, call: Call, asker: ServiceAsker, wakeMs?: number): Promise<ServicesCallResult> {
    const { starts } = this.deps
    /* Nothing was sent: the start failed, and may be tried again. */
    const unsent = (why: string, told: string): ServicesCallResult => {
      starts.ended(row.id, 'failed', why.slice(0, LIMITS.REASON))
      return callUnavailable(told)
    }
    const up = await this.deps.wake(row.agent.module, wakeMs)
    if (!up.ok) return unsent(up.why, 'The agent that would do it is not running, and did not come up in time. Ask again in a moment.')
    const root = row.folder
    const provider = this.deps.providers(call.service, root).find((one) => one.module === row.agent.module)
    const descriptor = provider ? serviceDescriptor(AGENT_TASKS, provider.descriptor) : null
    const origin = provider ? await this.deps.originOf(provider.module) : null
    if (!descriptor || !origin) return unsent(`${row.agent.name} cannot start it now: it is not running here, or its version is too old to take one.`, SERVICE_CALL_SAYS.none)
    const request = serviceRequest(call, { project: this.deps.pathOf(row.project) ?? root, place: row.place }, asker)
    if (!request) return unsent(START_SAYS.notPut, START_SAYS.notPut)
    const reason = `agent.tasks.start for ${asker.module}, ${asker.session ? 'asked by a conversation' : 'the person pressed'}`
    const relayed = await because(reason, () =>
      relayServiceCall({ origin, path: descriptor.start, spec: call.spec, request, pass: mintServerPass(), ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}) }),
    )
    this.#became(row, relayed)
    return relayed.result
  }

  #became(row: StartRow, { result, whole }: Relayed): void {
    const { starts } = this.deps
    const said = (verb: string, why: string) => `${row.agent.name} ${verb}: ${why.replace(/\.$/, '')}.`.slice(0, LIMITS.REASON)
    if (result.outcome === 'unavailable') return starts.ended(row.id, 'unknown', said('may not have started it', result.why))
    if (result.outcome === 'declined') return starts.ended(row.id, 'failed', said('didn’t start it', result.why))
    const got = agentTaskStartResult.safeParse(whole)
    if (!got.success) return starts.ended(row.id, 'unknown', said('may not have started it', SERVICE_CALL_SAYS.unreadable))
    if (got.data.outcome === 'declined') return starts.ended(row.id, 'failed', said('didn’t start it', got.data.why || 'it gave no reason'))
    if (!got.data.session) return starts.ended(row.id, 'unknown', `${row.agent.name} said it started it, and not which conversation that is. Look in its container.`)
    starts.answered(row.id, got.data.session, got.data.pending)
    this.#lookFor(starts.get(row.id))
  }

  /** The conversation of a start whose module just said what became of it: its record is read while it names it so, since it may go on under another id from here. */
  #lookFor(row: StartRow | null): void {
    if (row?.asker && row.token === null && row.outcome !== 'accepted') void this.#find(row).catch(() => null)
  }

  /** What became of a start its module accepted (`tasks.report`). True when it was one of these, whichever run of the host made it. */
  reported(module: string, report: TasksReportParams): boolean {
    const row = this.deps.starts.reported(module, report)
    if (!row) return false
    this.#lookFor(row)
    if (row.asker) this.#tell(row.project)
    else if (row.outcome === 'failed') this.deps.failed(row, row.why)
    this.deps.news(row.project)
    return true
  }

  /** A conversation was heard of with its token: whether it is one that was started is remembered by that. */
  saw(here: Here | null, token: string): void {
    if (here?.via === 'token' && here.module && here.conversation) this.deps.starts.saw({ module: here.module, conversation: here.conversation, token })
  }

  /** A project's lines, said again as they are. */
  restate(project: number): void {
    this.#tell(project)
  }

  /** The Inbox's lines for what conversations started in a project: whole, as every list of the host's is. */
  #tell(project: number): void {
    const { starts } = this.deps
    const rows = starts.startedByConversations(project, starts.now() - STARTS_LISTED_MS).slice(-LIMITS.ACTIVITY_ITEMS)
    this.deps.list(
      project,
      rows.flatMap((row): ActivityItem[] => {
        const state = this.#state(row)
        /* Not answered yet: nothing to say of it. */
        if (state.phase === 'starting' && row.handle === null) return []
        const place = row.place
        return [
          {
            id: startItemId(row.id),
            state: 'done',
            label: startLabel(state),
            detail: startDetail({ by: this.deps.nameOf(row.asker!.module), session: row.asker!.session, through: this.deps.nameOf(row.module) }, state.why),
            ...(place ? { place: { ...(place.epic ? { epic: place.epic, ...(place.parts.length ? { parts: [...place.parts] } : {}) } : {}), ...(place.kehikko ? { kehikko: place.kehikko } : {}) } } : {}),
            since: row.at,
            priority: 'low',
          },
        ]
      }),
    )
  }
}

/** A conversation's place, as one started for it is filed: its own. */
function placeOf(here: Here): ConversationPlace | null {
  const place = conversationPlaceSchema.safeParse({ epic: here.epic, parts: here.parts, kehikko: here.key, ...(here.epic && here.space?.length ? { space: here.space } : {}) })
  return place.success ? place.data : null
}
