import type { Database } from 'bun:sqlite'
import {
  CONTENT_STEP_STATUS,
  PLACE_FACTS_PARAM,
  recordedPlaceResult,
  runStateOf,
  stepsStatusOf,
  type SessionFacts,
  type StatusStep,
  type StepRefState,
  type StepRun,
  type StepsStatusResult,
} from 'kehikot-module-protocol'

import { sessionIdOf } from '../messages/agentMessages.ts'
import { PLACE_PARAM, RECORDED_PLACE_PATH } from '../messages/doorPlaces.ts'

/**
 * Whose turn each step of an epic is (`steps.status`, protocol 2.119.0), worked out on EVERY ask and kept
 * nowhere: not in a file, not in `frame.sqlite`, not in the Inbox. What it is read from:
 *
 * - the published plans (`steps.list`'s union), with the person's own `marked` and `aside` on a step;
 * - the conversations this host started for a step: the `agent_starts` rows that name one (`step`, written by
 *   the start of a step, `stepFolders.ts`), read with one query; a host whose rows name no step has none;
 * - what each agent module says of such a conversation NOW (its live facts beside the recorded place, asked by
 *   the conversation's place token): at most `STATUS_RUNS` conversations an ask, `FACTS_AT_ONCE` at a time,
 *   `FACTS_MS` each, one ask per conversation however many readers ask at once, and an answer reused for
 *   `FACTS_KEEP_MS` (in memory). One that does not answer in time is `unknown`, never idle, never done;
 * - the step's refs as the tracker reading this host holds says (no request is made for them);
 * - gates and `after`.
 *
 * The rule is the protocol's (`stepsStatusOf`, `turnOf`), so every host says the same of the same facts. The
 * cached facts are the only thing held, for seconds, and a restart forgets them: the next ask asks again.
 */

/** How many conversations' facts one ask looks at, the newest first. The rest are `unknown`. */
export const STATUS_RUNS = 16
/** How long an agent module gets to say what one conversation is doing. */
export const FACTS_MS = 1500
/** How many are asked at once. */
export const FACTS_AT_ONCE = 4
/** How long one answer is reused. */
export const FACTS_KEEP_MS = 5000
/** How many of a project's newest rows naming a step are read: far past `STATUS_RUNS` for one epic. */
const ROWS_READ = 400
const ANSWER_MAX = 8 * 1024 * 1024

/** One conversation started for a step, as the start's row says it. */
export interface StepStart {
  id: number
  step: { module: string; epic: string; id: string }
  agent: { module: string; name: string }
  outcome: string
  /** What `start` answered, which its module reports by; null while it has not answered. */
  handle: string | null
  conversation: string | null
  token: string | null
  folder: string
  at: number
}

/** What the conversation's module said of it: its facts, `{ running: false }` for one it has no record of, null for no answer. */
export type FactsSaid = SessionFacts | null

export interface StepStatusDeps {
  db: Database
  /** The project this host holds at a folder, by id; null for none. */
  projectOf(root: string): number | null
  /** The loose steps `steps.list` answers for the space (protocol 2.138.0, any depth), in its order; null when the project has no such space. */
  stepsOf(root: string, space: readonly string[]): StatusStep[] | null
  /** What the tracker reading holds of these refs, starting no read; a ref it does not hold is left out. */
  refStates(root: string, refs: readonly string[]): ReadonlyMap<string, 'open' | 'merged' | 'closed'>
  /** Ask a conversation's module what it is doing, by its place token, within `ms`. */
  facts(one: { module: string; token: string; project: string }, ms: number): Promise<FactsSaid>
  /**
   * The place token of a start's conversation when its row has none yet: looked for and bound to the row as the
   * relay of a call does (`ServiceCalls.tokenOf`), null when none is found. Absent: such a start is `unknown`.
   */
  bind?(start: number): Promise<string | null>
  /** Told when what an ask worked out differs from the last one for that epic: an input moved. */
  moved?(root: string, epic: string | null): void
  now?(): number
}

/** The start rows of a project that name a step of this epic (`step`, written by a start for a step, `stepFolders.ts`), the newest first: one query. */
export function stepStartsOf(db: Database, project: number, epic: string): StepStart[] {
  const rows = db
    .query<
      { id: number; step: string | null; agent: string; agent_name: string; outcome: string; handle: string | null; conversation: string | null; token: string | null; folder: string; at: number },
      [number, number]
    >('select id, step, agent, agent_name, outcome, handle, conversation, token, folder, at from agent_starts where project = ? and step is not null order by id desc limit ?')
    .all(project, ROWS_READ)
  const out: StepStart[] = []
  for (const row of rows) {
    const step = stepIn(row.step)
    if (!step || step.epic !== epic) continue
    out.push({ id: row.id, step, agent: { module: row.agent, name: row.agent_name }, outcome: row.outcome, handle: row.handle, conversation: row.conversation, token: row.token, folder: row.folder, at: row.at })
  }
  return out
}

/**
 * Whether any step's turn in a project can hang on what an agent module says of a conversation: a start for a step
 * that did not fail. Without one, an agent's activity in the Inbox moves no step's turn, so it is no news for
 * `steps.status` (#548: every Inbox report re-read every epic's steps on every page that shows whose turn they are).
 */
export function hasStepRuns(db: Database, project: number): boolean {
  return db.query<{ one: number }, [number]>("select 1 as one from agent_starts where project = ? and step is not null and outcome != 'failed' limit 1").get(project) !== null
}

/** A row's step, as the start wrote it; anything else is none. */
function stepIn(text: string | null): StepStart['step'] | null {
  if (!text) return null
  try {
    const said = JSON.parse(text) as Record<string, unknown>
    const ok = (value: unknown, most: number) => typeof value === 'string' && value.length > 0 && value.length <= most
    return said && ok(said.module, 64) && ok(said.epic, 80) && ok(said.id, 80) ? { module: said.module as string, epic: said.epic as string, id: said.id as string } : null
  } catch {
    return null
  }
}

/**
 * A start whose conversation may still be doing something: its module is asked. A failed start is not, nor one
 * nothing says it by — no token, and no handle or id to find one with.
 */
const asksAbout = (start: StepStart): boolean => start.outcome !== 'failed' && (start.token !== null || start.handle !== null || start.conversation !== null)
/** The record's outcome as `runStateOf` reads it: a start still being made or accepted is starting. */
const outcomeOf = (outcome: string): string => (outcome === 'making' || outcome === 'accepted' ? 'starting' : outcome)
const absolute = (path: string) => path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)

export class StepStatus {
  readonly #kept = new Map<string, { at: number; said: FactsSaid }>()
  readonly #asking = new Map<string, Promise<FactsSaid>>()
  readonly #last = new Map<string, string>()
  /** Starts whose token was looked for and not found, and when: not looked for again for `FACTS_KEEP_MS`. */
  readonly #unbound = new Map<number, number>()
  readonly #binding = new Map<number, Promise<string | null>>()
  /** How many times a module was asked, for tests that count. */
  asked = 0

  constructor(private readonly deps: StepStatusDeps) {}

  #now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** One conversation's facts: reused while fresh (unless `fresh`), asked once however many wait for it. */
  #facts(start: StepStart & { token: string }, root: string, fresh = false): Promise<FactsSaid> {
    const key = `${start.agent.module}\n${start.token}`
    const kept = this.#kept.get(key)
    if (!fresh && kept && this.#now() - kept.at < FACTS_KEEP_MS) return Promise.resolve(kept.said)
    const asking = this.#asking.get(key)
    if (asking) return asking
    this.asked += 1
    /* Held to the time limit here too, whatever the asking does: an answer later than that is none. */
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<FactsSaid>((done) => (timer = setTimeout(() => done(null), FACTS_MS + 100)))
    const ask = Promise.race([this.deps.facts({ module: start.agent.module, token: start.token, project: root }, FACTS_MS).catch(() => null), late])
      .then((said) => {
        clearTimeout(timer)
        this.#asking.delete(key)
        /* No answer is not kept: the next ask asks again. */
        if (said !== null) this.#kept.set(key, { at: this.#now(), said })
        return said
      })
    this.#asking.set(key, ask)
    return ask
  }

  /**
   * A start's place token: its row's, or one looked for as the relay of a call looks (`bind`), and bound to the
   * row there. Looked for once however many wait; not found, not looked for again for a while.
   */
  #tokenOf(start: StepStart): Promise<string | null> {
    if (start.token !== null) return Promise.resolve(start.token)
    if (!this.deps.bind) return Promise.resolve(null)
    const missed = this.#unbound.get(start.id)
    if (missed !== undefined && this.#now() - missed < FACTS_KEEP_MS) return Promise.resolve(null)
    const binding = this.#binding.get(start.id)
    if (binding) return binding
    const bind = this.deps
      .bind(start.id)
      .catch(() => null)
      .then((token) => {
        this.#binding.delete(start.id)
        if (token === null) this.#unbound.set(start.id, this.#now())
        else this.#unbound.delete(start.id)
        return token
      })
    this.#binding.set(start.id, bind)
    return bind
  }

  /** The facts of the newest `STATUS_RUNS` starts that may be doing something, `FACTS_AT_ONCE` at a time. */
  async #gather(starts: readonly StepStart[], root: string, fresh = false): Promise<Map<number, FactsSaid>> {
    const asked = starts.filter(asksAbout).slice(0, STATUS_RUNS)
    const out = new Map<number, FactsSaid>()
    let next = 0
    const worker = async () => {
      while (next < asked.length) {
        const start = asked[next++]!
        const token = await this.#tokenOf(start)
        out.set(start.id, token === null ? null : await this.#facts({ ...start, token }, root, fresh))
      }
    }
    await Promise.all(Array.from({ length: Math.min(FACTS_AT_ONCE, asked.length) }, worker))
    /* Forget what is long past. */
    for (const [key, kept] of this.#kept) if (this.#now() - kept.at > 10 * FACTS_KEEP_MS) this.#kept.delete(key)
    for (const [id, at] of this.#unbound) if (this.#now() - at > 10 * FACTS_KEEP_MS) this.#unbound.delete(id)
    return out
  }

  /**
   * `steps.status` for the loose steps of one space of the project at `root`, at any depth (protocol 2.138.0); null when
   * the project has no such space. A start on a step names its plan's epic (`step` is the older spelling of a space),
   * so only a top-level space's steps have runs; whose turn a started step has is its space's (`spaces.states`).
   * Nothing is written.
   */
  async status(root: string, space: readonly string[], fresh = false): Promise<StepsStatusResult | null> {
    const steps = this.deps.stepsOf(root, space)
    if (steps === null) return null
    const project = this.deps.projectOf(root)
    const epic = space.length === 1 ? space[0]! : null
    const starts = project === null || epic === null ? [] : stepStartsOf(this.deps.db, project, epic)
    const facts = await this.#gather(starts, root, fresh)
    const runs = new Map<string, StepRun[]>()
    for (const start of starts) {
      const key = JSON.stringify([start.step.module, start.step.id])
      const said = facts.get(start.id) ?? null
      const branch = said?.work?.find((one) => one.folder === start.folder)?.branch ?? said?.work?.[0]?.branch
      const run: StepRun = {
        agent: { ...start.agent },
        session: start.conversation,
        state: runStateOf(outcomeOf(start.outcome), asksAbout(start) ? said : start.outcome === 'failed' ? {} : null),
        ...(said?.waits ? { waits: said.waits } : {}),
        at: new Date(start.at).toISOString(),
        ...(absolute(start.folder) ? { folder: start.folder } : {}),
        ...(branch ? { branch } : {}),
      }
      runs.set(key, [...(runs.get(key) ?? []), run])
    }
    const refs = [...new Set(steps.flatMap((step) => [...step.refs, ...step.gates.flatMap((gate) => (gate.ref ? [gate.ref] : []))]))]
    const states = refs.length ? this.deps.refStates(root, refs) : new Map<string, 'open' | 'merged' | 'closed'>()
    const result = {
      steps: stepsStatusOf(steps, {
        refState: (ref): StepRefState => states.get(ref) ?? 'unknown',
        runsOf: (module, id) => runs.get(JSON.stringify([module, id])) ?? [],
      }),
    }
    const print = JSON.stringify(result.steps.map((one) => [one.module, one.id, one.turn, one.why, one.runs.map((run) => [run.session, run.state, run.waits ?? null]), one.refs]))
    const at = JSON.stringify([root, ...space])
    const before = this.#last.get(at)
    this.#last.set(at, print)
    if (before !== undefined && before !== print) this.deps.moved?.(root, space[0] ?? null)
    return result
  }

  readonly #rechecking = new Map<string, { again: boolean; done: Promise<void> }>()

  /**
   * An agent's activity in the project at `root` moved (an Inbox turn): work out again whose turn the steps are, for
   * every top-level space a reader asked about, and let `status`'s own comparison tell `moved` only where that moved.
   * An Inbox turn that moved no step's turn is no news (PERFORMANCE: every turn told every page to re-read every epic).
   * A space nobody asked about is not worked out: its first reader reads it as it is. The facts are asked again past
   * this reader's own few seconds (`fresh`); `facts` is the host's cache, which the module's report already moved.
   * One at a time per project: turns while one runs are worked out once after it.
   */
  recheck(root: string): Promise<void> {
    const running = this.#rechecking.get(root)
    if (running) {
      running.again = true
      return running.done
    }
    const state = { again: false, done: Promise.resolve() }
    state.done = (async () => {
      do {
        state.again = false
        const spaces = [...this.#last.keys()]
          .map((key) => JSON.parse(key) as string[])
          .filter((key) => key[0] === root && key.length === 2)
          .map((key) => key.slice(1))
        for (const space of spaces) await this.status(root, space, true).catch(() => null)
      } while (state.again)
      this.#rechecking.delete(root)
    })()
    this.#rechecking.set(root, state)
    return state.done
  }
}

/**
 * Ask a conversation's module what it is doing, by its place token (`facts` beside the recorded place,
 * protocol 2.114.0), within `ms`. Null when it does not answer or say; `{ running: false }` when the
 * conversation is closed for good, or nothing here runs its module any more.
 */
export async function askFacts(
  deps: { originOf(module: string): Promise<string | null>; fetch?: typeof fetch },
  one: { module: string; token: string; project: string },
  ms: number,
): Promise<FactsSaid> {
  return (await askFactsAnswer(deps, one, ms)).said
}

/** One ask's answer, and the conversation its module says the token is (`sessionIdOf`), when it says. */
export interface FactsAnswer {
  said: FactsSaid
  session: string | null
}

/** `askFacts`, with the conversation its module says the token is (`sessionIdOf`) when it says one: what `FactsCache` keys a report by. */
export async function askFactsAnswer(
  deps: { originOf(module: string): Promise<string | null>; fetch?: typeof fetch },
  one: { module: string; token: string; project: string },
  ms: number,
): Promise<FactsAnswer> {
  try {
    const origin = await deps.originOf(one.module)
    if (!origin) return { said: { running: false }, session: null }
    const url = `${origin}${RECORDED_PLACE_PATH}?${PLACE_PARAM}=${encodeURIComponent(one.token)}&project=${encodeURIComponent(one.project)}&${PLACE_FACTS_PARAM}=1`
    const response = await (deps.fetch ?? fetch)(url, { signal: AbortSignal.timeout(ms) })
    const text = response.ok ? await response.text() : ''
    const read = text && text.length <= ANSWER_MAX ? recordedPlaceResult.safeParse(JSON.parse(text)) : null
    if (!read?.success) return { said: null, session: null }
    /* No place: closed for good when the module says so; otherwise a record it has not read, which says nothing. */
    if (read.data.place === null) return { said: read.data.closed ? { running: false } : null, session: null }
    const conversation = (read.data.place as { conversation?: string | null }).conversation
    return { said: read.data.place.facts ?? null, session: conversation ? sessionIdOf(conversation, one.token) : null }
  } catch {
    return { said: null, session: null }
  }
}

/** How often, at most, the news that a project's step status may have moved is told. */
export const NEWS_EVERY_MS = 1000

/**
 * The news that what `steps.status` answers may have changed (`CONTENT_STEP_STATUS`), told at most once a
 * second per project: the first at once, the rest gathered into one at the end of the second. Several epics
 * moved in one second are told as one change of no one epic (null), which a reader takes as any. A step's
 * record (protocol 2.124.0, `stepRecord.ts`) is told the same way, under its own source (`CONTENT_STEP_RECORD`).
 *
 * `moved` is called by what the readers read from, when it moved (#548): never on news that may have moved nothing,
 * such as an agent's words in the Inbox.
 */
export class StepNews {
  readonly #last = new Map<string, number>()
  readonly #waiting = new Map<string, { epic: string | null; timer: ReturnType<typeof setTimeout> }>()

  constructor(
    private readonly announce: (root: string, source: string, epic: string | null) => void,
    private readonly now: () => number = Date.now,
    private readonly source: string = CONTENT_STEP_STATUS,
  ) {}

  moved(root: string, epic: string | null): void {
    const waiting = this.#waiting.get(root)
    if (waiting) {
      if (waiting.epic !== epic) waiting.epic = null
      return
    }
    const since = this.now() - (this.#last.get(root) ?? -Infinity)
    if (since >= NEWS_EVERY_MS) return this.#tell(root, epic)
    const timer = setTimeout(() => {
      const held = this.#waiting.get(root)
      this.#waiting.delete(root)
      this.#tell(root, held?.epic ?? null)
    }, NEWS_EVERY_MS - since)
    ;(timer as { unref?: () => void }).unref?.()
    this.#waiting.set(root, { epic, timer })
  }

  #tell(root: string, epic: string | null): void {
    this.#last.set(root, this.now())
    this.announce(root, this.source, epic)
  }

  close(): void {
    for (const { timer } of this.#waiting.values()) clearTimeout(timer)
    this.#waiting.clear()
  }
}
