import { AGENT_TASKS, agentTaskView, serviceDescriptor, type ConversationPlace, type TasksReportParams } from 'kehikot-module-protocol'

import type { AdoptTask } from '../../src/shared/adoption.ts'
import { reportSaid, startAgentSession, type AgentSessionDeps } from './agentSession.ts'

/**
 * The agent's conversation about each tracker item being adopted, from the person's press until they
 * adopt it: kept here so that the dialog shows the same one however often it is opened (a second press
 * once started a second conversation), and learns what became of it.
 *
 * ## Started, and followed
 *
 * `start` brings the agent's module up when it is not running (`wake`), hands it the prompt
 * (`startAgentSession`) at the person's own place, and answers within `ANSWER_WITHIN_MS` with how far it
 * got. A module answers `start` before its program runs (protocol 2.99.0), so `starting` becomes
 * `started` — with the module's page for the conversation — or `failed` when the module reports
 * (`reported`, from `tasks.report`). Every change is told to the pages (`changed`).
 *
 * In memory: a conversation outlives the host. An adoption run keeps its task here under `run:<id>`
 * (`adoption.ts`), and what survives a restart — the agent, the conversation's ids, its page, what it
 * proposed — is the run's record (`adoptRuns.ts`), brought level with what is held here as it is read.
 */
export interface AdoptTasksDeps extends AgentSessionDeps {
  /** Bring a module up that is not running; why not, in words, when it cannot be. Absent: it is as it is. */
  wake?(module: string): Promise<{ ok: true } | { ok: false; why: string }>
  /** Something about a project's items changed: every page reads again. */
  changed(project: number): void
  clock?: () => number
}

/** How long a start's answer is waited for before the page is told it is still starting. Under the page's own 10 s. */
export const ANSWER_WITHIN_MS = 6000
/** How long a task may stay `starting`: longer, and its module has not said what became of it, so it may be tried again. */
export const STARTING_MOST_MS = 180_000
const MOST = 200

export interface AdoptStart {
  project: number
  item: string
  root: string
  agent: { module: string; name: string }
  prompt: string
  title: string
  place: ConversationPlace | null
  /** The kehikko the conversation is kept on, by name. */
  where: string | null
}

interface Held {
  task: AdoptTask
  title: string
  root: string
  at: number
  /** What `start` answered: what the module reports by. Null until it has answered. */
  session: string | null
  /** The conversation's own id, once the module reported it (`tasks.report`'s `conversation`). */
  conversation: string | null
}

export class AdoptTasks {
  readonly #held = new Map<string, Held>()
  /** Reports that came before the answer to the start they are about. */
  readonly #early = new Map<string, TasksReportParams>()
  constructor(private readonly deps: AdoptTasksDeps) {}

  get(project: number, item: string): AdoptTask | null {
    const held = this.#held.get(`${project}|${item}`)
    return held ? this.#now(held) : null
  }

  /** The task as it stands: one whose module never said what became of it has failed. */
  #now(held: Held): AdoptTask {
    if (held.task.phase === 'starting' && this.#clock() - held.at > STARTING_MOST_MS) {
      held.task = { ...held.task, phase: 'failed', why: `${held.task.name} has not said whether it started. Look in its container, or try again.` }
    }
    return held.task
  }

  #clock(): number {
    return (this.deps.clock ?? Date.now)()
  }

  /** Every item of a project an agent has, with its task. */
  of(project: number): { item: string; task: AdoptTask }[] {
    const prefix = `${project}|`
    return [...this.#held].filter(([key]) => key.startsWith(prefix)).map(([key, held]) => ({ item: key.slice(prefix.length), task: this.#now(held) }))
  }

  /** What the module calls the task's conversation: what `start` answered, and its own id once reported. */
  sessionOf(project: number, item: string): { session: string | null; conversation: string | null } | null {
    const held = this.#held.get(`${project}|${item}`)
    return held ? { session: held.session, conversation: held.conversation } : null
  }

  forget(project: number, item: string): void {
    this.#held.delete(`${project}|${item}`)
  }

  /** Start the agent on the item, unless one has it already (started or starting). Answers how far it got. */
  async start(ask: AdoptStart): Promise<AdoptTask> {
    const key = `${ask.project}|${ask.item}`
    const was = this.#held.get(key)
    if (was && this.#now(was).phase !== 'failed') return was.task
    const held: Held = { task: { ...ask.agent, phase: 'starting', view: null, why: '', where: ask.where }, title: ask.title, root: ask.root, at: this.#clock(), session: null, conversation: null }
    this.#held.set(key, held)
    if (this.#held.size > MOST) this.#held.delete(this.#held.keys().next().value!)
    const run = this.#run(ask, held).catch((error: unknown) => {
      held.task = { ...held.task, phase: 'failed', why: `${ask.agent.name} could not be started: ${error instanceof Error ? error.message : String(error)}.` }
    })
    const told = run.then(() => this.deps.changed(ask.project))
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([told, new Promise<void>((done) => (timer = setTimeout(done, ANSWER_WITHIN_MS)))])
    clearTimeout(timer)
    return held.task
  }

  async #run(ask: AdoptStart, held: Held): Promise<void> {
    const fail = (why: string) => {
      held.task = { ...held.task, phase: 'failed', why }
    }
    const up = await this.deps.wake?.(ask.agent.module)
    if (up && !up.ok) return fail(up.why)
    const got = await startAgentSession(this.deps, { module: ask.agent.module, root: ask.root, prompt: ask.prompt, title: ask.title, place: ask.place })
    if (!got.ok) return fail(got.why)
    held.session = got.session
    held.task = { ...held.task, name: got.name }
    const early = this.#early.get(`${got.module}\n${got.session}`)
    if (early) this.#apply(held, early)
    else if (!got.pending) held.task = { ...held.task, phase: 'started', view: this.#view(held, got.session), session: got.session }
  }

  /** What became of an accepted task (`tasks.report`), from the module it was handed to. */
  reported(module: string, report: TasksReportParams): void {
    for (const [key, held] of this.#held) {
      if (held.task.module !== module || held.session !== report.session) continue
      this.#apply(held, report)
      this.deps.changed(Number(key.split('|')[0]))
      return
    }
    if (![...this.#held.values()].some((held) => held.task.module === module && held.session === null && held.task.phase === 'starting')) return
    this.#early.set(`${module}\n${report.session}`, report)
    if (this.#early.size > MOST) this.#early.delete(this.#early.keys().next().value!)
  }

  #apply(held: Held, report: TasksReportParams): void {
    const failed = reportSaid({ name: held.task.name, title: held.title }, report)
    if (report.conversation) held.conversation = report.conversation
    held.task = failed
      ? { ...held.task, phase: 'failed', why: failed }
      : { ...held.task, phase: 'started', view: this.#view(held, report.conversation ?? report.session), session: report.conversation ?? report.session }
  }

  /** The module's own page for one conversation, on its origin; null when it says none now. */
  #view(held: Held, session: string): string | null {
    const provider = this.deps.providers(AGENT_TASKS, held.root).find((one) => one.module === held.task.module)
    const tasks = provider ? serviceDescriptor(AGENT_TASKS, provider.descriptor) : null
    return tasks ? agentTaskView(tasks, session) : null
  }
}
