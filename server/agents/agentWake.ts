/**
 * Bring an agent's module up for a task the person pressed for, when it is not running: the same start
 * as opening a kehikko it is on, waited for until it answers. A module the person stopped stays stopped,
 * and why not is always in words for the dialog that asked.
 */
export interface WakeDeps {
  nameOf(module: string): string
  /** Whether the host read it answering, at the last look. */
  ready(module: string): boolean
  /** Stopped by the person in the modules menu: theirs to start again. */
  stoppedByPerson(module: string): boolean
  /** Whether this host can start it, and why not. */
  startable(module: string): { ok: true } | { ok: false; why: string }
  begin(module: string): void
  /** Whether this host is bringing it up now. */
  starting(module: string): boolean
  /** Look again at who answers. */
  look(module: string): Promise<void>
  wait?: (ms: number) => Promise<void>
  clock?: () => number
}

/** How long a module may take to come up for a task. A build after an update is the slow case. */
export const WAKE_WITHIN_MS = 60_000
const LOOK_EVERY_MS = 500

export async function wakeForTask(deps: WakeDeps, module: string, within = WAKE_WITHIN_MS): Promise<{ ok: true } | { ok: false; why: string }> {
  if (deps.ready(module)) return { ok: true }
  const name = deps.nameOf(module)
  if (deps.stoppedByPerson(module)) return { ok: false, why: `${name} is stopped. Press Start on it in the Kehikko modules menu, then try again.` }
  const can = deps.startable(module)
  if (!can.ok) return { ok: false, why: `${name} is not running, and Kehikot cannot start it: ${can.why}` }
  const clock = deps.clock ?? Date.now
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))
  const until = clock() + within
  deps.begin(module)
  do {
    await wait(LOOK_EVERY_MS)
    await deps.look(module)
    if (deps.ready(module)) return { ok: true }
    if (!deps.starting(module)) deps.begin(module)
  } while (clock() < until)
  return { ok: false, why: `${name} is not running and did not answer within ${Math.round(within / 1000)} s of being started.` }
}
