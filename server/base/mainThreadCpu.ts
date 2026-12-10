/**
 * The CPU time this process's main thread has used since it began, in milliseconds (user and system).
 *
 * The main thread is the one event loop every request, stream and agent call waits on, so the time it ran is the time
 * this host's own work held that loop. Wall time is not: a machine that stops the process (a busy CI runner, a laptop
 * under load) makes wall time grow while the host does nothing, and waiting on a child process or the disk is not the
 * loop being held. `process.threadCpuUsage()` counts the calling thread alone — a Worker's or the runtime's helper
 * threads' time is not in it. Used by the start's timeline (`startupTimeline.ts`) and the stall line (`loopStalls.ts`).
 */
export function mainThreadCpuMs(): number {
  const { user, system } = process.threadCpuUsage()
  return (user + system) / 1000
}
