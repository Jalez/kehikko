/**
 * Protocol 2.179.0: what the modules told of their sessions' moves (`content.changed` with `topic: 'facts'` and the
 * session's token), shared by every `Sessions` of this host — the board's (`noticeRoutes.ts`) and the checkouts
 * list's (`workFacts.ts`) — so one push spares both their asks. Memory only: a restarted host knows of no push, reads
 * each session once (it has never been told of it), and goes back to the module's own pushes as they arrive.
 *
 * A module is taken to push once it has pushed at all since the host started: an older module (before 2.179.0) cannot,
 * and is asked on the clock as before. Its sessions are then read when they move, and otherwise only by the safety
 * net (`RESTING_MS`). A safety-net answer that differs from what was last read is a move nobody was told of: logged
 * as a bug and counted (`caught`), like the news feed's catches.
 */
export class FactsPushes {
  readonly #modules = new Set<string>()
  /** The push count when each session was last told of. */
  readonly #told = new Map<string, number>()
  #seq = 0
  #caught = 0

  constructor(private readonly log: (line: string) => void = (line) => console.warn(line)) {}

  /** A module said the place or facts of its session moved. */
  told(module: string, token: string): void {
    this.#modules.add(module)
    this.#told.set(token, ++this.#seq)
  }

  /** Whether a module has pushed since this host started. */
  pushes(module: string): boolean {
    return this.#modules.has(module)
  }

  /** Where the pushes stand now: what an ask remembers, to know later whether its session moved since. */
  seq(): number {
    return this.#seq
  }

  /** Whether a session was told of after `seq`. */
  movedSince(token: string, seq: number): boolean {
    return (this.#told.get(token) ?? 0) > seq
  }

  /** The safety net found a move no push told of. */
  caught(module: string, what: string): void {
    this.#caught += 1
    this.log(`kehikko: BUG: ${module} moved a session without saying so (${what}); the safety read caught it (${this.#caught} so far)`)
  }

  /** How many moves the safety net caught. */
  catches(): number {
    return this.#caught
  }

  forget(token: string): void {
    this.#told.delete(token)
  }

  /** The module is gone, or restarted: it is asked on the clock until it pushes again. */
  moduleGone(module: string): void {
    this.#modules.delete(module)
  }
}
