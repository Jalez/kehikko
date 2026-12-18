import { exitedLine, MIN_RUN_MS } from '../modules/lifecycle.ts'
import type { Failure } from './state.ts'

/** What the host knows the moment it hears a process it started end, before it has looked again. */
export interface EndHeard {
  /** It never answered, or ran less than `MIN_RUN_MS`: a start that failed, not a module that died. */
  failedToStart: boolean
  /** Takes back what was said at once, unless something has been said since. */
  takeBack(): void
}

/**
 * Heard: a process this host started has ended (`Supervisor.ended`). A start that failed is said at
 * once, before the supervisor sweeps: a sweep already out when the process ended reads the module as
 * not answering and is told to the page first, which then read only "it is not running" about a
 * program this host ran and saw stop (#1122). The supervisor takes it back when its sweep says
 * otherwise: something else answers there, or a new start began.
 */
export function endHeard(
  id: string,
  at: number,
  code: number | null,
  known: {
    now: number
    starting: ReadonlyMap<string, number>
    failures: Map<string, Failure>
    /** The module's name as a person reads it, and its registered address (none: nothing is said yet). */
    name: string
    url: string | undefined
    logs: { file(id: string): string; tail(file: string): string[] }
  },
): EndHeard {
  const failedToStart = known.starting.has(id) || known.now - at < MIN_RUN_MS
  const log = known.logs.file(id)
  const said: Failure | null = failedToStart && known.url ? { line: exitedLine(known.name, known.url, code, log), detail: known.logs.tail(log) } : null
  if (said) known.failures.set(id, said)
  return {
    failedToStart,
    takeBack: () => {
      if (said && known.failures.get(id) === said) known.failures.delete(id)
    },
  }
}
