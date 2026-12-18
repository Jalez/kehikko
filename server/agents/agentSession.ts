import { LIMITS, HOST_CALLER, SERVICE_CALLER_HEADER, SERVICE_PASS_HEADER, type ServiceProvider, type TasksReportParams } from 'kehikot-module-protocol'
import { mintServerPass } from 'kehikot-module-protocol/serve'

/**
 * Hand something to an agent: start a NEW session in an agent module with a short prompt, as if the
 * person pressed "New session" in its container and typed it. The one host step every "hand this to
 * an agent" action takes (adopting a tracker item is the first, `adoption.ts`), filed at the PLACE the
 * person stands in: filed at no place it was in no container's list, on any kehikko, and the person saw
 * nothing happen.
 *
 * One call to the module's `agent.tasks` start (protocol 2.88.0), held to `AGENT_START_MS`, answered
 * with the session or why not — in the module's own words where it gave some, naming it always. The
 * prompt is short: the agent finds what it needs with the tools it already has. Nothing here scans,
 * builds a brief, polls or runs in the background.
 *
 * ## Accepted, then started (protocol 2.99.0)
 *
 * A module answers `start` at once — `started` with `pending: true`, an acceptance — and boots its
 * program afterwards: before 2.99.0 every module booted first, a program slow to boot ran past this
 * host's wait, and the person was told the agent did not answer while the conversation started
 * anyway. An acceptance is success here (`pending` in the answer, which the page says as "is starting
 * it"). The task is kept (`AcceptedTasks`) so that what the module later reports with `tasks.report`
 * is answered: a failure goes in the person's Inbox in words, naming the module and the task. The wait
 * stays for a module built before 2.99.0, which still answers only once its conversation runs.
 */

export interface AgentSessionDeps {
  /** The modules providing a service now, for a project folder. */
  providers(service: string, root: string): ServiceProvider[]
  /** A module's registered origin. */
  originOf(module: string): Promise<string | null>
  /** Where an accepted task is kept until its module reports on it (protocol 2.99.0). */
  accepted?: AcceptedTasks
  fetch?: typeof fetch
}

/** How long an agent module has to say it started the session. Under the page's own wait (10 s). */
export const AGENT_START_MS = 8000

/** How long a start's answer is waited for before the page is told it is still starting. Under the page's own 10 s. */
export const ANSWER_WITHIN_MS = 6000
/** How long a task may stay `starting`: longer, and its module has not said what became of it, so it may be tried again. */
export const STARTING_MOST_MS = 180_000

export type AgentStarted = { ok: true; module: string; name: string; session: string; pending: boolean } | { ok: false; why: string; noAgent?: true }

/** A task a module accepted (protocol 2.99.0), kept until it reports what became of it. */
export interface AcceptedTask {
  module: string
  /** The module's registered name, as the person reads it. */
  name: string
  session: string
  /** The project folder it was started in. */
  root: string
  title: string
  at: number
}

/** How long an accepted task's report is waited for: a program that has not booted in this long has failed anyway. */
export const ACCEPTED_KEPT_MS = 60 * 60 * 1000

/** What became of an accepted task, as the host says it to the person, or null when there is nothing to say. */
export function reportSaid(task: Pick<AcceptedTask, 'name' | 'title'>, report: TasksReportParams): string | null {
  if (report.outcome !== 'failed') return null
  const why = report.why.trim().replace(/\.$/, '') || 'it gave no reason'
  return `${task.name} couldn’t start “${task.title}”: ${why}.`.slice(0, LIMITS.REASON)
}

/**
 * The tasks agent modules accepted and have not yet said became of (protocol 2.99.0), in memory: a
 * report is about a start minutes ago, and a restart of the host ends the wait for one. A report is
 * taken once, from the module the task was handed to, and only for a task this host handed it.
 */
export class AcceptedTasks {
  readonly #tasks = new Map<string, AcceptedTask>()
  constructor(private readonly clock: () => number = Date.now) {}

  #sweep(): void {
    const now = this.clock()
    for (const [key, task] of this.#tasks) if (now - task.at > ACCEPTED_KEPT_MS) this.#tasks.delete(key)
    while (this.#tasks.size > 256) this.#tasks.delete(this.#tasks.keys().next().value!)
  }

  accepted(task: Omit<AcceptedTask, 'at'>): void {
    this.#sweep()
    this.#tasks.set(`${task.module}\n${task.session}`, { ...task, at: this.clock() })
  }

  /** The task a module reports on, taken out; null for one this host did not hand it, or forgot. */
  take(module: string, session: string): AcceptedTask | null {
    this.#sweep()
    const key = `${module}\n${session}`
    const task = this.#tasks.get(key) ?? null
    this.#tasks.delete(key)
    return task
  }
}

/** A module refused a service call: its `error` or `why`, when it gave one. */
export class ModuleRefused extends Error {}

/**
 * POST to a module's service route as this host, vouched (`SERVICE_PASS_HEADER`), held to `ms`.
 * Throws `ModuleRefused` with the module's words, or with what happened, in a sentence.
 */
export async function callModule(deps: Pick<AgentSessionDeps, 'originOf' | 'fetch'>, module: string, path: string, body: unknown, ms: number): Promise<unknown> {
  const origin = await deps.originOf(module)
  if (!origin) throw new ModuleRefused(`${module} is not registered here`)
  const control = new AbortController()
  const timer = setTimeout(() => control.abort(), ms)
  try {
    const response = await (deps.fetch ?? fetch)(`${new URL(origin).origin}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', [SERVICE_CALLER_HEADER]: HOST_CALLER, [SERVICE_PASS_HEADER]: mintServerPass() },
      body: JSON.stringify(body),
      signal: control.signal,
    })
    const got = (await response.json().catch(() => null)) as unknown
    if (!response.ok) {
      const said = got && typeof got === 'object' ? ((got as { error?: unknown; why?: unknown }).error ?? (got as { why?: unknown }).why) : null
      throw new ModuleRefused(typeof said === 'string' && said ? said.slice(0, LIMITS.REASON) : `it answered HTTP ${response.status}`)
    }
    return got
  } catch (error) {
    if (control.signal.aborted) throw new ModuleRefused(`it did not answer within ${Math.round(ms / 1000)} s`)
    if (error instanceof ModuleRefused) throw error
    throw new ModuleRefused(`it could not be reached (${error instanceof Error ? error.message : String(error)})`)
  } finally {
    clearTimeout(timer)
  }
}
