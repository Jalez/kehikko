import type { Room } from '../git/githubRoom.ts'
import { isHeldNotice } from '../../src/shared/githubShare.ts'
import type { ReadBy } from './readPlan.ts'
import type { Source } from './sources.ts'

/**
 * Whether a read of GitHub may start now, within Kehikot's budget for the person's account. A read that may not is not
 * made: the reading stays, with its age, and nothing is called failed. It is said once per wait in the log, and in one
 * quiet line of the Trackers menu (`paused`) when the share itself is used. The person's own press is never held here.
 */
export type RoomFor = (read: 'background' | 'looking') => Room

export class ReadGate {
  #saidUntil = 0

  constructor(
    private readonly room: RoomFor | undefined,
    private readonly log: (line: string) => void,
    private readonly now: () => number,
  ) {}

  /** Why this read waits, or null when it may go. A project that also reads another tracker goes: only its GitHub calls are held, each by the budget. */
  holds(sources: readonly Pick<Source, 'tracker' | 'host'>[], by: ReadBy): string | null {
    if (!this.room || by === 'press' || !sources.length || !sources.every((one) => one.tracker === 'github' && one.host === 'github.com')) return null
    const room = this.room(by === 'looking' ? 'looking' : 'background')
    if (room.ok) return null
    if (this.now() >= this.#saidUntil) {
      this.#saidUntil = room.until ?? this.now() + 60 * 60_000
      this.log(`tracker: background reads of GitHub wait: ${room.why}`)
    }
    return room.why
  }

  /** The sentence the Trackers menu says while the share is used (not while reads are only spread out), or null. */
  paused(): string | null {
    const room = this.room?.('looking')
    return room && !room.ok ? `${room.why}.` : null
  }
}

/** Why a read the budget stopped part way was not kept, when nothing better is known. */
export const HELD_SAID = 'Kehikot kept to its share of your GitHub limit. What was last read is shown.'

/** Sources as stored, without an error that was only Kehikot holding its own read back (an older host kept that as one): nothing failed. */
export const unheld = <S extends { error: string | null }>(sources: readonly S[]): S[] => sources.map((one) => (isHeldNotice(one.error) ? { ...one, error: null } : one))
