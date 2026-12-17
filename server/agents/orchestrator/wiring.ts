import { linkKey, runStateOf, strictlyBelow, type ActivityItem, type AgentMessage, type SpaceChain, type SpaceNode, type StepRef, type StepRunState, type StepsStatusResult } from 'kehikot-module-protocol'

import type { Entry } from '../../../src/shared/inbox.ts'
import type { StartsRule } from '../../../src/shared/serviceCalls.ts'
import { sessionIdOf } from '../../messages/agentMessages.ts'
import { tokenUsedAt, type Here } from '../../messages/doorPlaces.ts'
import type { Project } from '../../projects/projects.ts'
import { readSpaceLinks, stackedOf } from '../../projects/spaceLinks.ts'
import { eachStateNode, readSpaceStates } from '../../projects/spaceStates.ts'
import { spaceTreeView } from '../../projects/spaces.ts'
import type { AgentStarts, StartRow } from '../agentStarts.ts'
import type { RunningSaid } from '../restartRuns.ts'
import type { FactsSaid } from '../stepStatus.ts'
import type { QuestionWaits } from '../../../src/shared/orchestrator.ts'
import type { Orchestration } from './orchestration.ts'
import { OrchestratorQuestions } from './questions.ts'
import { blockedOf, withBlocked } from './runBlocked.ts'
import { toldParent } from './silentRuns.ts'
import { heardOf } from './quietRuns.ts'
import { readOnce } from './lookReads.ts'
import { SpaceConcerns } from './spaces.ts'
import { fromAConversation, onceEach, parentReader, senderSpace, subSpaceReports } from './subSpaceReports.ts'
import type { ParentStore } from './store.ts'
import { OrchestratorWatcher, type RunLook, type SpacesLook, type ThreadNews, type WatchedLink } from './watch.ts'
import type { Database } from 'bun:sqlite'
import { closedRuns } from '../runCloses.ts'

export { heldReadsOf, runsAgentsOf } from './heldReads.ts'

/**
 * The parents' watcher and every space's notes, made from what the host process holds (protocol 2.128.0), so
 * `server.ts` hands over its parts and wires the triggers, and nothing of the rule lives there. Everything read here
 * is what the host has already: `steps.status`'s cache, the Inbox's open entries, the tracker reading through it,
 * the links file, the messages record.
 */

export interface WatchWiring {
  db: Database
  store: ParentStore
  starts: AgentStarts
  /** What the modules said runs, as a look reads it (#835, `restartRuns.ts`). */
  runningSaid?: Pick<RunningSaid, 'saw'>
  orchestration: Orchestration
  /** `steps.status` (`StepStatus.status`), with its cache. */
  status(root: string, epic: string): Promise<StepsStatusResult | null>
  /** A conversation's live facts by its place token (`askFacts`). */
  facts(one: { module: string; token: string; project: string }, ms: number): Promise<FactsSaid>
  /** Every message of a project, newest first (`AgentMessages.all`). */
  messages(project: number): readonly AgentMessage[]
  /** Whether a session was handed message `id` already (`AgentMessages.shown`): the one record of what it was told. */
  shown(project: number, session: { module: string; session: string }, id: number): boolean
  entries(project: number): readonly Entry[]
  /** Whether a module runs conversations (delivers messages to them): only theirs are a sub-space's news (`fromAConversation`). */
  runsAgents?(module: string): boolean
  nameOf(module: string): string
  say(project: number, to: { module: string; session: string }, body: string): { ok: true; id: number } | { ok: false; why: string }
  moduleUp(module: string): boolean
  wakeModule(module: string): Promise<boolean>
  resolve(token: string): Promise<{ here: Here | null }>
  inbox(project: number, items: ActivityItem[]): void
  /** A space's chain of sub-spaces now (`chainAt`, the same read my_place says it from): each parent's next up. */
  chain?(project: Project, space: readonly string[], reads?: Map<string, Promise<unknown>>): Promise<{ tree: readonly SpaceNode[]; chain: SpaceChain | null }>
  projectById(id: number): Project | null
  rule(): StartsRule
  changed(project: number): void
  log(line: string): void
  /** The place tokens issued in a project, newest first (`tokensOf`): where a conversation's own token is looked for. */
  tokens?(project: Project): readonly { token: string; module: string }[]
  /** Mark an entry's question answered by a parent space's conversation (`Inbox.answerBySpace`); false when it no longer asks it. */
  answered?(project: number, module: string, id: string, entered: number, text: string, space: string): boolean
}

/**
 * What a conversation waits for the person for, asked of its own module now (`facts.waits`, protocol 2.117.0): its
 * place token is found among the project's by resolving each of its module's until one names it (kept once found),
 * then its facts are asked. Null when it cannot be found or asked, or says it waits for nothing: unknown never hands a
 * question over (`questionForParent`).
 */
export function waitsAsker(w: Pick<WatchWiring, 'tokens' | 'resolve' | 'facts'>): (project: Project, module: string, session: string) => Promise<QuestionWaits> {
  const asked = conversationAsker(w)
  return async (project, module, session) => {
    const waits = (await asked(project, module, session))?.facts?.waits
    return waits === 'permission' || waits === 'answer' || waits === 'decision' ? waits : null
  }
}

/**
 * A conversation's place and live facts, by its module and session: its place token is found among the project's by
 * resolving each of its module's until one names it (kept once found), then its facts are asked of its own module.
 * Null when it cannot be found; `facts` null when its module does not say.
 */
export function conversationAsker(w: Pick<WatchWiring, 'tokens' | 'resolve' | 'facts'>): (project: Project, module: string, session: string) => Promise<{ here: Here; facts: FactsSaid } | null> {
  const known = new Map<string, string>()
  return async (project, module, session) => {
    const at = `${project.id}\n${module}\n${session}`
    let token = known.get(at) ?? null
    let found: Here | null = null
    if (token) found = (await w.resolve(token).catch(() => ({ here: null }))).here
    if (!token || !found) {
      token = null
      for (const one of (w.tokens?.(project) ?? []).filter((t) => t.module === module).slice(0, 16)) {
        const { here } = await w.resolve(one.token).catch(() => ({ here: null }))
        if (here?.module === module && here.conversation && sessionIdOf(here.conversation, one.token) === session) {
          token = one.token
          found = here
          known.set(at, token)
          break
        }
      }
    }
    if (!token || !found) return null
    const facts = await w.facts({ module, token, project: project.path }, 1500).catch(() => null)
    return { here: found, facts }
  }
}

/** A step's change as its refs' states say: open while one is open, merged or closed once all are, null when none is known. */
export function changeOf(refs: readonly StepRef[]): 'open' | 'merged' | 'closed' | null {
  const known = refs.filter((one) => one.state !== 'unknown')
  if (!known.length || known.length < refs.length) return known.some((one) => one.state === 'open') ? 'open' : null
  if (known.some((one) => one.state === 'open')) return 'open'
  return known.some((one) => one.state === 'merged') ? 'merged' : 'closed'
}

const iso = (at: number): string => new Date(at).toISOString()

/**
 * The messages that are a parent space's threads' news (#666): sent to its conversation, or a reply to a message it
 * sent — and only from a CONVERSATION placed in one of the space's sub-spaces, at any depth below (`strictlyBelow`), and
 * only while its conversation has not been handed it. Never its own, never a module's or the host's own (no session),
 * never one from its own space, a sibling's or anywhere else above or beside it: those reach it through its messages
 * like any other, and are no news of its sub-spaces. What it was handed is the message store's word (`shown`, its
 * cursor), never a second record. The thread is the message replied to, or the message itself.
 */
export function threadNewsOf(
  all: readonly AgentMessage[],
  self: { module: string; session: string },
  space: readonly string[],
  after: number,
  since: number,
  shown: (id: number) => boolean,
  runsAgents: (module: string) => boolean = () => true,
): ThreadNews[] {
  const own = (one: AgentMessage) => one.from.module === self.module && one.from.session === self.session
  const sent = all.filter(own)
  const mine = new Set(sent.map((one) => one.id))
  /* Answered by it since — a reply to it, or to its thread, or in its thread — is a message it was shown (#697). */
  const answered = (one: AgentMessage) => sent.some((o) => o.id > one.id && (o.replyTo === one.id || o.replyTo === (one.replyTo ?? one.id) || (one.thread !== null && o.thread === one.thread)))
  return all
    .filter((one) => one.id > after && Date.parse(one.at) >= since && fromAConversation(one, runsAgents) && !own(one))
    .filter((one) => strictlyBelow(space, senderSpace(one)))
    .filter((one) => (one.to.session?.module === self.module && one.to.session.session === self.session) || (one.replyTo !== null && mine.has(one.replyTo)))
    .filter((one) => !shown(one.id) && !answered(one))
    .map((one) => ({ id: one.id, thread: one.replyTo ?? one.id, from: one.from.name, kind: one.kind }))
    .sort((a, b) => a.id - b.id)
}

/**
 * What one session sent replying to one message, oldest first: who to, the body, and whether it was the person's own
 * (a message the person typed through a page is never a session's, so never a parent's answer).
 */
export function repliesOf(all: readonly AgentMessage[], self: { module: string; session: string }, to: number): { id: number; body: string; to: { module: string; session: string } | null; person: boolean }[] {
  return all
    .filter((one) => one.replyTo === to && one.from.module === self.module && one.from.session === self.session)
    .map((one) => ({ id: one.id, body: one.body, to: one.to.session ? { module: one.to.session.module, session: one.to.session.session } : null, person: one.from.person === true }))
    .sort((a, b) => a.id - b.id)
}

/** The states its module says only of a conversation whose program runs (`runStateOf`: `running: true`, or waiting). */
const RUNS: ReadonlySet<StepRunState> = new Set<StepRunState>(['working', 'waits', 'finished'])

/** A run for a step, as `steps.status` says it: its state, its step's turn, its change, its branch. */
export function stepRunLook(row: StartRow, status: StepsStatusResult | null | undefined): RunLook | null {
  const step = status?.steps.find((one) => one.module === row.step!.module && one.id === row.step!.id)
  if (!step) return null
  const run = step.runs.find((one) => one.agent.module === row.agent.module && one.at === iso(row.at))
  return {
    state: run?.state ?? (row.outcome === 'failed' ? 'failed' : 'unknown'),
    ...(run?.waits ? { waits: run.waits } : {}),
    turn: step.turn,
    change: changeOf(step.refs),
    branch: run?.branch ?? null,
  }
}

/**
 * What each run of a parent's tree is doing now: a step's from `steps.status`'s cache, any other's from its module's facts.
 * A run whose own Inbox entry says it waits on a permission prompt waits for the person's permission, whatever its facts
 * could not tell (#742, `runBlocked.ts`): never "stalled".
 */
export async function runsOf(
  w: Pick<WatchWiring, 'status' | 'facts'> & Partial<Pick<WatchWiring, 'entries' | 'db'>> & Pick<WatchWiring, 'runningSaid'>,
  project: Project,
  rows: readonly StartRow[],
  reads?: Map<string, Promise<unknown>>,
): Promise<Map<number, RunLook>> {
  const out = await looksOf(w, project, rows, reads)
  /* What its module says of it now: a run whose program runs survived any restart before now (#835, `restartRuns.ts`). */
  for (const [id, look] of out) if (RUNS.has(look.state)) w.runningSaid?.saw(id)
  const entries = w.entries?.(project.id) ?? []
  for (const row of rows) {
    const look = out.get(row.id)
    const over = look?.state === 'finished' || look?.state === 'failed'
    if (!over && blockedOf(entries, row)) out.set(row.id, { ...look, state: 'waits', waits: 'permission' })
    /* Said to work: when anything was last heard of it, for its quiet (#965, `quietRuns.ts`). */
    else if (look?.state === 'working') out.set(row.id, { ...look, heard: heardOf(row, row.token && w.db ? safeUsed(w.db, row.token) : null, entries) })
  }
  return out
}

/** A token's last use, or null where the frame database holds no tokens (a test's). */
function safeUsed(db: Database, token: string): number | null {
  try {
    return tokenUsedAt(db, token)
  } catch {
    return null
  }
}

async function looksOf(w: Pick<WatchWiring, 'status' | 'facts'>, project: Project, rows: readonly StartRow[], reads?: Map<string, Promise<unknown>>): Promise<Map<number, RunLook>> {
  const out = new Map<number, RunLook>()
  const epics = [...new Set(rows.flatMap((row) => (row.step ? [row.step.epic] : [])))]
  const statuses = new Map(await Promise.all(epics.map(async (epic) => [epic, await readOnce(reads, `status\n${epic}`, () => w.status(project.path, epic).catch(() => null))] as const)))
  await Promise.all(
    rows.map(async (row) => {
      if (row.step) {
        const look = stepRunLook(row, statuses.get(row.step.epic))
        if (look) out.set(row.id, look)
        return
      }
      /* A run for no step: what its module says of it, by its token, asked once a look (`readOnce`). */
      const token = row.outcome !== 'failed' ? row.token : null
      const facts = token ? await readOnce(reads, `facts\n${row.agent.module}\n${token}`, () => w.facts({ module: row.agent.module, token, project: project.path }, 1500).catch(() => null)) : null
      const outcome = row.outcome === 'making' || row.outcome === 'accepted' ? 'starting' : row.outcome
      out.set(row.id, { state: runStateOf(outcome, facts), ...(facts?.waits ? { waits: facts.waits } : {}), branch: facts?.work?.[0]?.branch ?? null })
    }),
  )
  return out
}

export function orchestratorWatching(w: WatchWiring): { watcher: OrchestratorWatcher; spaces: SpaceConcerns } {
  /* Which modules run conversations, asked once per module per read, not once per message. */
  const runsAgents = () => onceEach((module) => w.runsAgents?.(module) ?? true)
  const links = (project: Project): WatchedLink[] => {
    const read = readSpaceLinks(project.path)
    if (!read.ok) return []
    const stacked = stackedOf(read.file)
    return read.file.links.map((one) => ({ from: one.from, to: one.to, kind: one.kind, stacked: stacked.has(linkKey(one)) }))
  }
  /*
   * Each space's state, and what blocks what (the links file's blocks links and the plans' order, steps not started
   * included), from the one reader the protocol's `spaces.states` answers from (`spaceStates.ts`): no map setting, no
   * drawing, no second reading of the file.
   */
  const spacesOf = async (project: Project, tops: readonly string[]): Promise<SpacesLook> => {
    const read = await readSpaceStates({ db: w.db, project, entries: w.entries(project.id), turns: w.status, nameOf: w.nameOf }, tops)
    const state = new Map(eachStateNode(read.nodes).map((node) => [node.key, node.state]))
    const blockers = new Map<string, string[]>()
    for (const edge of read.edges) if (edge.kind === 'blocks') blockers.set(edge.to, [...(blockers.get(edge.to) ?? []), edge.from])
    return { state, blockers }
  }

  const spaces = new SpaceConcerns({
    store: w.store,
    starts: w.starts,
    tree: spaceTreeView,
    links,
    spaces: spacesOf,
    liveIn: (project, space) => w.orchestration.liveIn(project, space),
    reports: (project, since) =>
      w
        .messages(project)
        .filter((one) => one.kind === 'report' && one.from.session !== null && !one.from.person && Date.parse(one.at) >= since)
        .map((one) => ({ id: one.id, from: { module: one.from.module, session: one.from.session! }, space: senderSpace(one), toProject: one.to.project === true })),
    say: w.say,
  })

  /* Questions its sub-spaces meant for the person, while the person lets a parent answer them. */
  const questions = new OrchestratorQuestions(
    {
      entries: w.entries,
      waits: waitsAsker(w),
      held: (project, module, session) => w.orchestration.withheld(project, module, session),
      replies: (project, self, to) => repliesOf(w.messages(project), self, to),
      answered: (project, module, id, entered, text, space) => w.answered?.(project, module, id, entered, text, space) ?? false,
    },
    w.store,
    w.say,
    w.nameOf,
  )

  const watcher = new OrchestratorWatcher({
    questions,
    store: w.store,
    starts: w.starts,
    orchestration: w.orchestration,
    projectById: w.projectById,
    tree: spaceTreeView,
    entries: w.entries,
    nameOf: w.nameOf,
    runs: (project, rows, reads) => runsOf(w, project, rows, reads),
    spaces: spacesOf,
    step: async (project, step) => {
      const status = await w.status(project.path, step.epic).catch(() => null)
      const found = status?.steps.find((one) => one.module === step.module && one.id === step.id)
      return found ? { turn: found.turn, change: changeOf(found.refs), waits: found.runs.some((one) => one.state === 'waits') } : null
    },
    links,
    /* What its parents closed is never news again (`wakeRules.ts`, rule 1). */
    closed: () => closedRuns(w.db),
    threadNews: (project, self, space, after, since) => threadNewsOf(w.messages(project), self, space, after, since, (id) => w.shown(project, self, id), runsAgents()),
    /* A report named to a parent is one it may read and was not handed yet (`subSpaceReports.ts`, #688, #666). */
    reports: (project, space, since, exact, to) =>
      subSpaceReports(
        w.messages(project),
        exact ? { exact: space } : { within: space },
        since,
        to ? parentReader(to.self, to.space, w.entries(project)) : undefined,
        to ? (id) => w.shown(project, to.self, id) : undefined,
        runsAgents(),
      ),
    toldParent: (project, row, to) => toldParent(w.messages(project), row, parentReader(to.self, to.space, w.entries(project))),
    /* A run that waits on a permission prompt is said as blocked on it, with its command when its module said it (#742). */
    say: (project, to, body) => {
      const row = (start: string) => w.starts.get(Number(start))
      return w.say(project, to, withBlocked(body, (start) => {
        const one = row(start)
        return one && one.project === project ? blockedOf(w.entries(project), one) : null
      }))
    },
    moduleUp: w.moduleUp,
    wakeModule: w.wakeModule,
    inbox: w.inbox,
    ...(w.chain ? { chain: w.chain } : {}),
    rule: w.rule,
    changed: w.changed,
    also: (project) => spaces.look(project),
    log: w.log,
  })
  return { watcher, spaces }
}
