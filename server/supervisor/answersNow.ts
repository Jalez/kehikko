import type { Presence } from '../modules/discover.ts'

/**
 * Whether a module answers now, as the watch (`Supervisor.watch`) compares it: something took the
 * connection AND what the host last read there was not `silent`.
 *
 * `reached` alone is not it. A module whose event loop is held for a few seconds takes the
 * connection and does not answer its manifest in time: it is `silent` and `reached` (`discover.ts`,
 * "It is busy, not stopped"), and the page draws it as not answering. When it answers again it is
 * still `reached`, so a watch that compared only `reached` saw nothing change, told nobody, and the
 * container went on saying the module had not answered — until the person pressed Start, which
 * stopped a module that was by then fine and started it again. Seen on a machine running several
 * agent sessions: the agent module was busy for a moment after a press in its header, and stayed
 * "not answering" until Start.
 */
export function answersNow(reached: boolean, presence: Pick<Presence, 'condition'> | undefined): boolean {
  return reached && presence?.condition !== 'silent'
}
