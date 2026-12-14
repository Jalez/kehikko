/**
 * Bun's garbage-collection timer, off in a module this host starts (`start` in `launch.ts`). It wakes an idle
 * module's process 10-40 times a minute to find nothing (Linux, voluntary context switches of its main thread); off,
 * a module nobody asks anything sleeps. Garbage is still collected as a module allocates: over 10 minutes idle and
 * five bursts of 12,000 requests, four modules held within 2 MB of a run with it on. Not set on the host itself,
 * where it kept 15% more after a burst.
 *
 * Bun reads it only at its start, so it is the environment's. A value the host inherited stays, and a registration's
 * `env` overrides it, as any other variable.
 */
export const IDLE_GC_ENV = 'BUN_GC_TIMER_DISABLE'

export function idleGcEnv(env: Record<string, string | undefined> = process.env): Record<string, string> {
  return { [IDLE_GC_ENV]: env[IDLE_GC_ENV] ?? '1' }
}
