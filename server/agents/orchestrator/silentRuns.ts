import type { AgentMessage, DigestFact } from 'kehikot-module-protocol'
import { LIMITS } from 'kehikot-module-protocol'

import type { StartRow } from '../agentStarts.ts'
import { mayRead, type Reader } from '../../messages/agentMessages.ts'
import type { ParentStore } from './store.ts'

/**
 * A run's turn that ended with no report and no question to its parent (#4633 in the messages of 2026-12-17). A turn
 * that reported is never said: the report itself is shown to the parent. One that did not is said once for that turn's
 * end, `SILENT_AFTER_MS` after it, as "ended its turn without a report".
 *
 * Only the first such turn of a run that has told its parent nothing at all WAKES it: the parent would otherwise go on
 * waiting for a run that is over — one whose permission was refused, say. A later one rides along with the next wake:
 * one the person goes on talking to does not wake the parent at each of its turns. Whether a prompt was refused is not
 * known (its module says only that it waited on one), so the line says what is: it had asked.
 */

/** How long after its turn's end a run may still send its report, or go back to work. */
export const SILENT_AFTER_MS = 2 * 60_000

/** The event that wakes for a run that never told its parent anything, by start; kept as told for good. */
export const SILENT_KEY = 'run-silent:'
/** One turn's end, by start: kept as told until the run is seen in another turn. */
export const ENDED_KEY = 'run-finished:'
/** Kept in the parent's store once a run waited on a permission prompt. */
const ASKED_KEY = 'run-asked:'
/** The first look at a parent after this came tells nothing of the runs that had ended before it. */
const SEEDED = 'silent:seeded'

/** Why a run is said as silent: its turn ended, or it had waited on a permission prompt. */
export type Silent = 'ended' | 'asked'
/** A digest's fact with the host's own word on it; the protocol's digest reads no such field (`withSilent` says it). */
export type SilentFact = DigestFact & { silent?: Silent }
/** A turn's end to say: in which words, and whether it wakes the parent by itself. */
export interface Ended {
  silent: Silent
  wakes: boolean
}

/** A conversation as it signs its messages: its module, and each session id it is known by. */
export interface Speaker {
  module: string
  sessions: readonly string[]
}
export const speakerOf = (row: Pick<StartRow, 'agent' | 'conversation' | 'handle'>): Speaker => ({
  module: row.agent.module,
  sessions: [row.conversation, row.handle].flatMap((id) => (id === null ? [] : [id.slice(0, LIMITS.SHOW_ID)])),
})

/** What the watcher asks of its host for this. */
export interface SilentDeps {
  /** Whether a conversation told the parent's conversation anything since then (`toldParent`); absent, no turn's end is said. */
  toldParent?(project: number, who: Speaker, since: number, to: { self: { module: string; session: string }; space: readonly string[] }): boolean
}

/** Whether a conversation sent a report or a question the parent's conversation may read, since then. */
export function toldParent(all: readonly AgentMessage[], who: Speaker, since: number, parent: Reader): boolean {
  return all.some(
    (one) =>
      one.kind !== 'note' &&
      one.from.module === who.module &&
      one.from.session !== null &&
      who.sessions.includes(one.from.session.slice(0, LIMITS.SHOW_ID)) &&
      Date.parse(one.at) >= since &&
      mayRead(one, parent),
  )
}

/** The watcher's record of runs' turns, in memory: a restart waits afresh, and takes any report since the start as this turn's. */
export class SilentRuns {
  /** Since when a run is seen finished, and when it was last seen so: its next turn began after that. */
  readonly #finished = new Map<number, { since: number; last: number }>()
  /** From when a message is this turn's. */
  readonly #turn = new Map<number, number>()

  /**
   * The turns' ends of a parent's runs to say now, by start, and when to look again for one that ended too lately.
   * `told` says whether a run told its parent anything since then; null when there is no live conversation to tell.
   */
  look(
    store: Pick<ParentStore, 'told' | 'tell'>,
    parent: number,
    mine: readonly StartRow[],
    looks: ReadonlyMap<number, { state: string; waits?: string; turn?: string | null; change?: string | null }>,
    told: ((row: StartRow, since: number) => boolean) | null,
    now: number,
  ): { ended: Map<number, Ended>; again: number | null } {
    const ended = new Map<number, Ended>()
    const first = !store.told(parent, SEEDED), quiet: string[] = first ? [SEEDED] : []
    let again: number | null = null
    for (const row of mine) {
      const look = looks.get(row.id), key = `${ENDED_KEY}${row.id}`
      if (look?.state === 'waits' && look.waits === 'permission' && !store.told(parent, `${ASKED_KEY}${row.id}`)) quiet.push(`${ASKED_KEY}${row.id}`)
      const was = this.#finished.get(row.id)
      if (look?.state !== 'finished') {
        if (was) this.#turn.set(row.id, was.last)
        this.#finished.delete(row.id)
        continue
      }
      const since = was?.since ?? now
      this.#finished.set(row.id, { since, last: now })
      if (store.told(parent, key)) continue
      /* Nothing to say: it ended before this came, nobody is there to hear it, its step or change says it, or it reported in this turn. */
      const over = look.turn === 'done' || look.change === 'merged' || look.change === 'closed'
      if (first || over || told === null || told(row, this.#turn.get(row.id) ?? row.at)) {
        quiet.push(key, ...(first ? [`${SILENT_KEY}${row.id}`] : []))
        continue
      }
      if (now - since < SILENT_AFTER_MS) {
        again = Math.min(again ?? Infinity, since + SILENT_AFTER_MS)
        continue
      }
      const wakes = !store.told(parent, `${SILENT_KEY}${row.id}`) && !told(row, row.at)
      ended.set(row.id, { silent: wakes && store.told(parent, `${ASKED_KEY}${row.id}`) ? 'asked' : 'ended', wakes })
    }
    if (quiet.length) store.tell(parent, quiet)
    return { ended, again }
  }
}

/** A turn's end said as a silent run's is told as that turn's end too, so it is not said again beside it. */
export const withTurnsEnd = (keys: readonly string[]): string[] => keys.flatMap((key) => (key.startsWith(SILENT_KEY) ? [key, `${ENDED_KEY}${key.slice(SILENT_KEY.length)}`] : [key]))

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
