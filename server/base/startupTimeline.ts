/**
 * When each step of one host start happened, from the moment the process began.
 *
 * Kept so that "it starts slowly" can be answered with numbers rather than a
 * guess: the process starting, the server listening, the registry read, the
 * first sweep, each module started and answering, the page's first paint, and
 * the work that is deliberately put off until the modules on screen are up —
 * update checks, build checks, tracker reads. Written to the host's log once,
 * when the start has settled, and answered at `GET /host/startup`.
 *
 * Times are milliseconds since the process began (`performance.now()`, whose
 * origin is the process start in Bun). A step is kept the first time it is
 * marked and never moved: a later sweep is not "the registry read".
 *
 * Each step the host marks itself also says how much of that time its main
 * thread ran (`cpu`, `mainThreadCpu.ts`): the start's own work, which held the
 * loop, apart from waiting on git or the disk and from a machine that stopped
 * the process. Wall time says how long a person waited; `cpu` says how much of
 * that was this code. A step a page reported carries no `cpu`: it ran there.
 */
import { mainThreadCpuMs } from './mainThreadCpu.ts'

export type Mark = { step: string; at: number; cpu?: number }

/** Steps that, once all of them are in, say the start has settled. */
export type Settled = (marks: ReadonlyMap<string, number>) => boolean

/** What starts a line saying what the start does next. The desktop app's waiting room shows the sentence (`steps.rs` there). */
export const STEP_PREFIX = 'kehikot step: '

/**
 * What the start does after each of these steps, until it listens: one plain sentence each, said on
 * stdout as `kehikot step: <sentence>` the moment the step before is marked. A person waiting for the
 * window sees what it is waiting on instead of "Starting".
 */
export const NEXT_SAID: Readonly<Record<string, string>> = {
  'server code loaded': 'Opening the database.',
  'database open': 'Asking git about each project.',
  'git asked about the projects': 'Bringing each project up to date.',
  'projects moved to the tree': 'Reading the spaces of each project.',
  'trees of spaces read': 'Getting ready to answer.',
}

export class StartupTimeline {
  private readonly marks = new Map<string, Mark>()
  private logged = false

  constructor(
    private readonly now: () => number = () => performance.now(),
    private readonly log: (line: string) => void = (line) => console.log(line),
    private readonly cpu: () => number = mainThreadCpuMs,
    private readonly say: (line: string) => void = () => {},
  ) {}

  /** The first time `step` happened. `at`, when the caller measured it itself (a page's paint): then it has no `cpu`. */
  mark(step: string, at?: number): void {
    if (this.marks.has(step)) return
    const next = NEXT_SAID[step]
    if (next) this.say(`${STEP_PREFIX}${next}`)
    const when = Math.max(0, Math.round(at ?? this.now()))
    this.marks.set(step, at === undefined ? { step, at: when, cpu: Math.round(this.cpu()) } : { step, at: when })
  }

  has(step: string): boolean {
    return this.marks.has(step)
  }

  at(step: string): number | null {
    return this.marks.get(step)?.at ?? null
  }

  /** The step marked most recently, or null before any. */
  last(): string | null {
    let latest: Mark | null = null
    for (const mark of this.marks.values()) if (!latest || mark.at >= latest.at) latest = mark
    return latest?.step ?? null
  }

  /** Every step, in the order it happened. */
  list(): Mark[] {
    return [...this.marks.values()].map((mark) => ({ ...mark })).sort((a, b) => a.at - b.at)
  }

  /** The log's lines: one per step, with the gap since the one before and the main thread's time by then. */
  lines(): string[] {
    let before = 0
    return this.list().map(({ step, at, cpu }) => {
      const ran = cpu === undefined ? '' : `  cpu ${String(cpu).padStart(5)} ms`
      const line = `  ${String(at).padStart(6)} ms  (+${String(at - before).padStart(5)})${ran}  ${step}`
      before = at
      return line
    })
  }

  /** Written to the log once per start. `why`: what made it the moment (settled, or the time ran out). */
  write(why: string): void {
    if (this.logged) return
    this.logged = true
    this.log([`kehikko: startup timeline (${why}):`, ...this.lines()].join('\n'))
  }

  get written(): boolean {
    return this.logged
  }
}

/** The page's own steps a page may report (`POST /host/startup`), and nothing else. */
export const PAGE_STEPS = ['page script', 'page first paint', 'page modules read'] as const

/** Whether a page's report names a step it may report: one of `PAGE_STEPS`, or a module's first greeting. */
export function pageStep(step: unknown): string | null {
  if (typeof step !== 'string') return null
  if ((PAGE_STEPS as readonly string[]).includes(step)) return step
  const greeted = /^greeted ([a-z0-9][a-z0-9._-]{0,80})$/.exec(step)
  return greeted ? step : null
}
