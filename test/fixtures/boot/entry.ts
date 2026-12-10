/*
 * The host as the desktop app runs it: a page handed over before `server.ts` is evaluated
 * (`dev/build-sidecar.ts` does the same in the compiled binary), so the host serves `/` itself.
 * `KEHIKOT_TEST_PAGE` is the one file it serves. Used by `test/boot-budget.test.ts`.
 *
 * Every synchronous program the host runs is said in one line (`boot fixture: a synchronous program`):
 * it holds the loop while the main thread does not run, so neither its CPU time nor the stall line's part
 * the main thread ran would show it, and the test counts these instead.
 */
import { embed } from '../../../server/page/page.ts'

const spawnSync = Bun.spawnSync
;(Bun as { spawnSync: unknown }).spawnSync = (...args: unknown[]) => {
  const first = args[0] as string[] | { cmd?: string[] }
  console.log(`boot fixture: a synchronous program at ${Math.round(performance.now())} ms: ${(Array.isArray(first) ? first : (first.cmd ?? [])).slice(0, 6).join(' ')}`)
  return (spawnSync as (...a: unknown[]) => unknown)(...args)
}

embed(new Map([['/index.html', process.env.KEHIKOT_TEST_PAGE!]]))
await import('../../../server/server.ts')
