import type { Held } from './launch.ts'

/** How long the modules get to leave before the host that is going kills what is left. */
export const LEAVE_WITHIN_MS = 3_000

/**
 * Stop processes this host started, on its own way out, and wait until they
 * have gone.
 *
 * `Nursery.stop` signals and returns, and leaves the kill to a timer — right
 * for a host that goes on running, and no use to one that is about to exit:
 * the timer dies with it. So this waits. Each group is sent SIGTERM; whatever
 * is still running after `within` is sent SIGKILL. `within` is shorter than
 * the five seconds the desktop app gives this host before killing it, so the
 * second signal is always sent.
 *
 * Takes `Held`s, which only `Nursery.release` gives out, so like `stop` it
 * cannot be aimed at a process this host did not spawn; and it asks `alive()`
 * of the handle before each signal, for the reason `Nursery` does.
 */
export async function leaving(
  held: readonly Held[],
  within: number = LEAVE_WITHIN_MS,
  signal: (pid: number, sig: NodeJS.Signals) => void = (pid, sig) => {
    process.kill(pid, sig)
  },
): Promise<void> {
  /* A Worker is asked through the module host, within the same wait; never a signal to the process it shares. */
  for (const one of held) if (one.child.stop && one.child.alive()) one.child.stop(Math.max(0, within - 500))
  const send = (one: Held, sig: NodeJS.Signals) => {
    if (!one.child.alive() || one.child.stop) return
    try {
      signal(-one.child.pid, sig)
    } catch {
      /* Gone between the check and the signal. */
    }
  }
  for (const one of held) send(one, 'SIGTERM')
  const until = Date.now() + within
  while (Date.now() < until && held.some((one) => one.child.alive())) await new Promise((wake) => setTimeout(wake, 50))
  for (const one of held) send(one, 'SIGKILL')
}
