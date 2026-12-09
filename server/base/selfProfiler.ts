import type { CpuProfile } from './cpuProfile.ts'

/**
 * This process's own CPU profile, started and stopped in place: `node:inspector`'s `Session` and the inspector
 * protocol's `Profiler.start`/`Profiler.stop`, which Bun implements (verified on 1.4: native calls such as
 * `readdirSync` are frames of their own, and a compiled binary built with `--sourcemap` names the source files).
 * Nothing is opened to the network: the session is in-process. Nothing runs before `start` or after `stop`, so a
 * host that is not recording pays nothing.
 */

export interface SelfProfiler {
  stop(): Promise<CpuProfile>
}

type Post = (method: string, params?: object) => Promise<unknown>

/** Start profiling this process: the way to stop it and have the profile, or why it could not start. */
export async function startSelfProfile(intervalUs = 1000): Promise<{ ok: true; profiler: SelfProfiler } | { ok: false; why: string }> {
  let session: { connect(): void; disconnect(): void; post(method: string, params: object, done: (error: Error | null, result?: unknown) => void): void }
  try {
    const inspector = await import('node:inspector')
    session = new inspector.Session() as unknown as typeof session
    session.connect()
  } catch (error) {
    return { ok: false, why: `this runtime cannot profile itself (${(error as Error).message})` }
  }
  const post: Post = (method, params = {}) =>
    new Promise((settle, fail) => session.post(method, params, (error, result) => (error ? fail(error) : settle(result))))
  try {
    await post('Profiler.enable')
    /* Asked for; a runtime that keeps its own interval says no, and that is fine. */
    await post('Profiler.setSamplingInterval', { interval: intervalUs }).catch(() => undefined)
    await post('Profiler.start')
  } catch (error) {
    try {
      session.disconnect()
    } catch {
      /* Already gone. */
    }
    return { ok: false, why: `the profiler did not start (${(error as Error).message})` }
  }
  let stopped: Promise<CpuProfile> | null = null
  return {
    ok: true,
    profiler: {
      stop: () =>
        (stopped ??= (async () => {
          try {
            const result = (await post('Profiler.stop')) as { profile?: CpuProfile } | undefined
            if (!result?.profile || !Array.isArray(result.profile.nodes)) throw new Error('the profiler returned no profile')
            return result.profile
          } finally {
            await post('Profiler.disable').catch(() => undefined)
            try {
              session.disconnect()
            } catch {
              /* Already gone. */
            }
          }
        })()),
    },
  }
}
