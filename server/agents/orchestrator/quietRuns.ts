import { LIMITS, ORCHESTRATION, type ActivityItem } from 'kehikot-module-protocol'

import type { Entry } from '../../../src/shared/inbox.ts'
import type { StartRow } from '../agentStarts.ts'
import type { Project } from '../../projects/projects.ts'
import type { ParentStore } from './store.ts'

/**
 * A run the host counts at work that has gone quiet (#965). Sessions were counted "at work" for hours while their
 * program sat idle at its prompt: their module said `working` (the last label of a turn that had ended) and nothing
 * else, so nobody called them stalled, their slots were held (11 of 10 at work) and messages to them sat unshown.
 *
 * Whatever the module, a run whose state is `working` and that the host has heard nothing of — no call with its place
 * token (each tool call that has something to hand over, each prompt, each door call, each message read), no change of
 * its own Inbox entry's state — for `RUN_QUIET_MS` is stalled:
 *  - the watcher tells its parent space's conversation once (`run-stalled`, the same news as a run whose state stayed
 *    unknown) and its person once, as one Inbox item while it lasts (`RunStalls.list`);
 *  - it stops counting at work, so its slot is free and a queued start may begin (`budget.ts`, the start guard);
 *  - the next thing heard of it makes it working again: the item goes, it counts again, and a later quiet is told again.
 */

/** How long a run said to be working may go unheard of before it is stalled. */
export const RUN_QUIET_MS = 20 * 60_000

/** What a parent's store holds while one of its runs is stalled for its quiet, by start: `stalledNow` reads it. */
export const RUN_QUIET_KEY = 'run-quiet:'

/** The latest time a session was heard of: its token used, its entry's state entered, its start. */
export function heardOf(row: Pick<StartRow, 'at' | 'agent' | 'conversation' | 'handle'>, tokenUsed: number | null, entries: readonly Entry[]): number {
  const ids = [row.conversation, row.handle].filter((id): id is string => id !== null).map((id) => id.slice(0, LIMITS.SHOW_ID))
  const entered = entries.filter((one) => one.module === row.agent.module && !!one.session && ids.includes(one.session.slice(0, LIMITS.SHOW_ID))).map((one) => one.entered)
  return Math.max(row.at, tokenUsed ?? 0, ...entered)
}

/** Whether a look is of a run said to work that has been quiet for `RUN_QUIET_MS` at `now`. */
export function quietStalled(look: { state: string; heard?: number | null } | undefined, now: number): boolean {
  return look?.state === 'working' && typeof look.heard === 'number' && now - look.heard >= RUN_QUIET_MS
}

/** A clock time as a person reads it in a line: `14:01Z`. */
export const clockSaid = (at: number): string => new Date(at).toISOString().slice(11, 16) + 'Z'

export const QUIET_SAYS = {
  /** Why a run is stalled, after "stalled: " in a parent's read and a refused restart. */
  why: `its module says it works, but it has made no tool call and no change Kehikot heard of for ${RUN_QUIET_MS / 60_000} minutes (it may sit idle at its prompt); it no longer counts at work`,
  label: (title: string) => `“${title}” stalled: no tool call or change for ${RUN_QUIET_MS / 60_000} min`,
  detail: (heard: number, where: string) =>
    `Its module still says it works, but nothing was heard of it in ${where} since ${clockSaid(heard)}. It no longer counts at work, so a queued start may begin. Go to it to see whether it waits at its prompt; anything it does makes it working again.`,
} as const

/** What a look says of a run's stall: stalled now, heard of (a told stall is let go), or neither. */
export type Stall = 'stalled' | 'heard' | null

/**
 * The parents' watcher's record of stalls (`watch.ts`), in memory (a restart counts afresh): since when each run's state
 * has been unknown (stalled after `ORCHESTRATION.STALLED_MS`), each run stalled for its quiet, and the person's line for
 * each of those by project.
 */
export class RunStalls {
  readonly #unknownSince = new Map<number, number>()
  /** The person's lines, by project then start: what the watcher's Inbox list says with its own. */
  readonly items = new Map<number, Map<number, ActivityItem>>()

  /** One run's look: stalled (unknown too long, or quiet too long), heard of while said to work, or neither. */
  of(start: number, look: { state: string; heard?: number | null }, now: number): Stall {
    if (look.state !== 'unknown') this.#unknownSince.delete(start)
    else {
      const since = this.#unknownSince.get(start) ?? now
      this.#unknownSince.set(start, since)
      return now - since >= ORCHESTRATION.STALLED_MS ? 'stalled' : null
    }
    if (quietStalled(look, now)) return 'stalled'
    return look.state === 'working' && typeof look.heard === 'number' ? 'heard' : null
  }

  /** Mark in a parent's store which of its runs are stalled for their quiet (`stalledNow` reads it); the rest let go through `untell`. */
  mark(store: Pick<ParentStore, 'told' | 'tell'>, parent: number, mine: readonly StartRow[], looks: ReadonlyMap<number, { state: string; heard?: number | null }>, now: number, untell: string[]): void {
    for (const one of mine) {
      const look = looks.get(one.id), key = `${RUN_QUIET_KEY}${one.id}`
      if (quietStalled(look, now)) {
        if (!store.told(parent, key)) store.tell(parent, [key])
      } else if (look && store.told(parent, key)) untell.push(key)
    }
  }

  /**
   * The person's line for each run of a project's trees stalled for its quiet: one Inbox item while it lasts, gone when it
   * is heard of again. From the latest looks; a run its parent closed or the person stopped is no one's news.
   */
  list(project: Project, runs: Iterable<{ rows: readonly StartRow[]; looks: ReadonlyMap<number, { state: string; heard?: number | null }> }>, closed: ReadonlySet<number>, now: number, named: (ids: readonly string[]) => string): void {
    const out = new Map<number, ActivityItem>()
    for (const seen of runs) {
      for (const row of seen.rows) {
        const look = seen.looks.get(row.id)
        if (closed.has(row.id) || row.stopped !== null || !quietStalled(look, now)) continue
        const ids = row.space ?? row.place?.space ?? []
        out.set(row.id, {
          id: `run:${row.id}:stalled`,
          state: 'attention',
          label: QUIET_SAYS.label(row.title.slice(0, 80)).slice(0, LIMITS.ACTIVITY_LABEL),
          detail: QUIET_SAYS.detail(look!.heard!, ids.length ? named(ids) : project.name).slice(0, LIMITS.ACTIVITY_DETAIL),
          since: look!.heard! + RUN_QUIET_MS,
          priority: 'normal',
          ...(ids.length ? { place: { epic: ids[0]!, parts: ids.slice(1, 2), space: [...ids] } } : {}),
        })
      }
    }
    this.items.set(project.id, out)
  }
}
