/** Processes already signalled by Nursery.stop, including earlier runs of the same module. */
export class Ending<T extends { child: { alive(): boolean } }> {
  readonly #ending = new Map<string, Set<T>>()

  add(id: string, held: T): void {
    const ending = this.#ending.get(id) ?? new Set<T>()
    this.#ending.set(id, ending.add(held))
  }

  async ended(id: string, within: number): Promise<boolean> {
    const until = performance.now() + within
    for (;;) {
      const ending = this.#ending.get(id)
      for (const held of ending ?? []) if (!held.child.alive()) ending!.delete(held)
      if (!ending?.size) {
        this.#ending.delete(id)
        return true
      }
      const left = until - performance.now()
      if (left <= 0) return false
      await new Promise((wake) => setTimeout(wake, Math.min(50, left)))
    }
  }

  /** Hand any survivors to the host before its kill timers disappear. */
  release(): Map<string, T[]> {
    const left = new Map<string, T[]>()
    for (const [id, ending] of this.#ending) {
      const there = [...ending].filter((held) => held.child.alive())
      if (there.length) left.set(id, there)
    }
    this.#ending.clear()
    return left
  }
}
