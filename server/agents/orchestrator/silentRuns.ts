import type { AgentMessage, DigestFact } from 'kehikot-module-protocol'
import { LIMITS } from 'kehikot-module-protocol'

import type { StartRow } from '../agentStarts.ts'
import { mayRead, type Reader } from '../../messages/agentMessages.ts'
import type { ParentStore } from './store.ts'

/**
 * A run that ended its turn and never told its parent anything (#4633 in the messages of 2026-12-17): no report and no
 * question its parent may read since it was started. A turn's end alone wakes nobody (`wakeRules.ts`, rule 2), because
 * the run's report does; with no report, the parent went on waiting for a run that was over — one whose permission was
 * refused, say, and that stopped there.
 *
 * Such a run wakes its parent once, `SILENT_AFTER_MS` after its turn ended, as "ended its turn without a report".
 * Once per run: one the person goes on talking to does not wake the parent at each of its turns. Whether a prompt was
 * refused is not known (its module says only that it waited on one), so the line says what is: it had asked.
 */

/** How long after its turn's end a run may still send its report, or go back to work. */
export const SILENT_AFTER_MS = 2 * 60_000

/** A silent run's event, by start; kept as told for good. */
export const SILENT_KEY = 'run-silent:'
/** Kept in the parent's store once a run waited on a permission prompt. */
const ASKED_KEY = 'run-asked:'
/** The first look at a parent after this came tells nothing of the runs that had ended before it. */
const SEEDED = 'silent:seeded'

/** Why a run is said as silent: it just ended, or it had waited on a permission prompt. */
export type Silent = 'ended' | 'asked'
/** A digest's fact with the host's own word on it; the protocol's digest reads no such field (`withSilent` says it). */
export type SilentFact = DigestFact & { silent?: Silent }

/** What the watcher asks of its host for this. */
export interface SilentDeps {
  /** Whether a run told its parent's conversation anything since it was started (`toldParent`); absent, no run is said as silent. */
  toldParent?(project: number, row: StartRow, to: { self: { module: string; session: string }; space: readonly string[] }): boolean
}

/** Whether a run sent a report or a question its parent's conversation may read since it was started. */
export function toldParent(all: readonly AgentMessage[], row: Pick<StartRow, 'at' | 'agent' | 'conversation' | 'handle'>, parent: Reader): boolean {
  const ids = [row.conversation, row.handle].flatMap((id) => (id === null ? [] : [id.slice(0, LIMITS.SHOW_ID)]))
  return all.some(
    (one) =>
      one.kind !== 'note' &&
      one.from.module === row.agent.module &&
      one.from.session !== null &&
      ids.includes(one.from.session.slice(0, LIMITS.SHOW_ID)) &&
      Date.parse(one.at) >= row.at &&
      mayRead(one, parent),
  )
}

/** The watcher's record of runs that ended silently: since when each is finished, in memory (a restart waits afresh). */
export class SilentRuns {
  readonly #since = new Map<number, number>()

  /**
   * The runs of a parent to be said as silent now, by start, and when to look again for one that ended too lately.
   * `told` says whether a run told its parent anything; null when there is no live conversation to tell.
   */
  look(
    store: Pick<ParentStore, 'told' | 'tell'>,
    parent: number,
    mine: readonly StartRow[],
    looks: ReadonlyMap<number, { state: string; waits?: string; turn?: string | null; change?: string | null }>,
    told: ((row: StartRow) => boolean) | null,
    now: number,
  ): { silent: Map<number, Silent>; again: number | null } {
    const silent = new Map<number, Silent>()
    const first = !store.told(parent, SEEDED), quiet: string[] = first ? [SEEDED] : []
    let again: number | null = null
    for (const row of mine) {
      const look = looks.get(row.id)
      if (look?.state === 'waits' && look.waits === 'permission' && !store.told(parent, `${ASKED_KEY}${row.id}`)) quiet.push(`${ASKED_KEY}${row.id}`)
      if (look?.state !== 'finished') {
        this.#since.delete(row.id)
        continue
      }
      if (first) quiet.push(`${SILENT_KEY}${row.id}`)
      const since = this.#since.get(row.id) ?? now
      this.#since.set(row.id, since)
      /* Done, or its change merged or closed: the parent is told that. */
      if (first || told === null || store.told(parent, `${SILENT_KEY}${row.id}`) || look.turn === 'done' || look.change === 'merged' || look.change === 'closed' || told(row)) continue
      if (now - since >= SILENT_AFTER_MS) silent.set(row.id, store.told(parent, `${ASKED_KEY}${row.id}`) ? 'asked' : 'ended')
      else again = Math.min(again ?? Infinity, since + SILENT_AFTER_MS)
    }
    if (quiet.length) store.tell(parent, quiet)
    return { silent, again }
  }
}

const SAID: Record<Silent, string> = {
  ended: 'ended its turn without a report or a question to you; open its conversation, or message it, to learn where it stands.',
  asked: 'ended its turn without a report or a question to you, after it had asked the person for a permission, which may have been refused; open its conversation, or message it, to learn where it stands.',
}

/** A wake's digest with each silent run said as one; every other line as the protocol said it. */
export function withSilent(body: string, facts: readonly SilentFact[]): string {
  const by = new Map(facts.flatMap((fact): [string, Silent][] => (fact.silent && fact.start ? [[fact.start, fact.silent]] : [])))
  if (!by.size) return body
  return body
    .split('\n')
    .map((line) => {
      const found = /^(- the run (\S+) in .*) finished its turn\.$/.exec(line)
      const silent = found && by.get(found[2]!)
      return silent ? `${found[1]} ${SAID[silent]}` : line
    })
    .join('\n')
}
