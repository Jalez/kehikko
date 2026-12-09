import { AsyncLocalStorage } from 'node:async_hooks'

import { LIMITS } from 'kehikot-module-protocol'

/**
 * The reason the code running now was given (`because`), and whether it is traffic's own plumbing
 * (`untraced`), across awaits (`AsyncLocalStorage`); and the reason each program this host started
 * runs for. The record (`traffic.ts`), the caller lookup (`callers.ts`) and the sampler
 * (`trafficProcesses.ts`) all read it, so it is its own file and imports none of them.
 */

interface Context {
  reason: string | null
  /** True inside `untraced`: the plumbing of traffic itself, which is not recorded. */
  quiet: boolean
}

const context = new AsyncLocalStorage<Context>()

/** Run `work` with every call made inside it filed under `reason`. The innermost reason wins. */
export function because<T>(reason: string, work: () => T): T {
  const said = reason.trim().slice(0, LIMITS.TRAFFIC_REASON) || null
  if (said) lastGiven = said
  workStarted?.()
  const out = context.run({ reason: said, quiet: context.getStore()?.quiet ?? false }, work)
  if (said && out instanceof Promise) {
    const id = nextFlight++
    flying.set(id, { reason: said, since: Date.now() })
    const done = () => void flying.delete(id)
    out.then(done, done)
  }
  return out
}

/* Work past its synchronous part, while it is in flight: what a stall line names beside the last reason (`loopStalls.ts`). */
const flying = new Map<number, { reason: string; since: number }>()
let nextFlight = 0

/**
 * The work in flight now, newest first, with how long each has been, in ms. Newest: what a stall line needs is the
 * work that just ran, not a long wait (a module being started) that has held the first places for minutes.
 */
export const inFlight = (most = 5): { reason: string; ms: number }[] => {
  const now = Date.now()
  return [...flying.values()]
    .slice(-most)
    .reverse()
    .map((one) => ({ reason: one.reason, ms: now - one.since }))
}

/* Told each time work is given a reason, so a watcher that matters only while work runs sleeps otherwise (`loopStalls.ts`). */
let workStarted: (() => void) | null = null

/** Have `listen` told each time work begins (`because`); null: nobody. One listener: the host's stall watcher. */
export const whenWorkStarts = (listen: (() => void) | null): void => {
  workStarted = listen
}

/* The reason most recently given to any work, for a line about a stall (`loopStalls.ts`): the timer that hears it runs outside that work. */
let lastGiven: string | null = null

/** The reason most recently given to any work, wherever it ran; null before any. */
export const lastReason = (): string | null => lastGiven

/** Run `work` without recording what it calls: reading and noting traffic would otherwise fill the record with itself. */
export function untraced<T>(work: () => T): T {
  return context.run({ reason: context.getStore()?.reason ?? null, quiet: true }, work)
}

/** The reason the code running now was given, or null. */
export const reasonNow = (): string | null => context.getStore()?.reason ?? null

/**
 * The reason each program this host started was started for, by pid, while it runs: a connection the
 * sampler sees on that program (`trafficProcesses.ts`) is filed under it, not as "no reason given".
 */
const spawned = new Map<number, string>()
/** Why the program with this pid was started by this host, while it runs; null when it was not, or said nothing. */
export const spawnedFor = (pid: number): string | null => spawned.get(pid) ?? null
/** True inside `untraced`. */
export const quietNow = (): boolean => context.getStore()?.quiet === true
/** File the program this host just started with this pid under `reason`, while it runs. */
export const rememberSpawned = (pid: number, reason: string): void => void spawned.set(pid, reason)
/** The program with this pid has exited. */
export const forgetSpawned = (pid: number): void => void spawned.delete(pid)
