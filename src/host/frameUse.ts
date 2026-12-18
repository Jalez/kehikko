import type { ClickEvent } from '../shared/rows.ts'

/**
 * Whether the person has been in each module's page since its document loaded, and whether that
 * document has answered the host: what decides whether a reload an agent asks for could lose
 * anything (`shared/frameReload.ts`).
 *
 * Per DOCUMENT, not per container: a new document (a restart, a reload, a page that reloaded itself
 * in place) has not been used, and one that has been goes on counting as used however long ago it
 * was. What counts is the keyboard going into the frame (`watchClicks`), a press inside it
 * (`kehikot.pointer`), and something handed into it: a file dropped on it, a run or a line of text
 * pressed in its header or footer. Focus is all a page of another origin shows its host; what was
 * typed is never seen.
 *
 * A document that replaces another in a frame the keyboard is already in is used from its first
 * moment: no focus moves, so nothing else would say so.
 *
 * The page's alone, and never posted: it is read when the server hands this page an order.
 */
interface Doc {
  used: boolean
  greeted: boolean
  /** When the person was last seen in it; null before they were. */
  at: number | null
}

export class FrameUses {
  #docs = new Map<string, Doc>()
  #waiting = new Map<string, Set<(doc: Doc) => void>>()
  /** The frame the keyboard went into, until it leaves. */
  #inside: string | null = null
  readonly #now: () => number

  constructor(now: () => number = Date.now) {
    this.#now = now
  }

  /** A new document in `id`'s frame. `focused`: the keyboard is in that frame now. */
  fresh(id: string, focused: boolean): void {
    this.#docs.set(id, { used: focused, greeted: false, at: focused ? this.#now() : null })
  }

  /** The frame is gone, with its document. */
  gone(id: string): void {
    this.#docs.delete(id)
  }

  /** The person went into it, or something was handed into it. */
  used(id: string): void {
    const doc = this.#docs.get(id)
    if (!doc) return
    doc.used = true
    doc.at = this.#now()
  }

  /** A click this window saw (`watchClicks`): into a frame, or out of every one. */
  clicked(event: ClickEvent): void {
    if (event.kind === 'frame') this.entered(event.id)
    else if (event.kind === 'chrome' || event.kind === 'outside') this.left()
  }

  /** The keyboard went into its frame: the person is in it until it goes elsewhere (`left`). */
  entered(id: string): void {
    if (this.#inside !== id) this.left()
    this.#inside = id
    this.used(id)
  }

  /** The keyboard is in no frame any more: whoever had it was in use until now. */
  left(): void {
    if (this.#inside !== null) this.used(this.#inside)
    this.#inside = null
  }

  /** How long since the person was last seen in it; null when they have not been since its document loaded. */
  sinceMs(id: string): number | null {
    const at = this.#docs.get(id)?.at ?? null
    return at === null ? null : Math.max(0, this.#now() - at)
  }

  /** Its document answered the host. */
  greeted(id: string): void {
    const doc = this.#docs.get(id)
    if (!doc) return
    doc.greeted = true
    for (const tell of [...(this.#waiting.get(id) ?? [])]) tell(doc)
  }

  of(id: string): { framed: boolean; used: boolean; greeted: boolean } {
    const doc = this.#docs.get(id)
    return { framed: doc !== undefined, used: doc?.used ?? false, greeted: doc?.greeted ?? false }
  }

  /**
   * Whether a document AFTER the one there now answers the host within `ms`. The old one may still
   * say something while it is being taken down, so its word does not count.
   */
  nextAnswer(id: string, ms: number): Promise<boolean> {
    const old = this.#docs.get(id)
    return new Promise((resolve) => {
      const waiting = this.#waiting.get(id) ?? new Set()
      this.#waiting.set(id, waiting)
      const done = (came: boolean) => {
        clearTimeout(timer)
        waiting.delete(tell)
        if (!waiting.size && this.#waiting.get(id) === waiting) this.#waiting.delete(id)
        resolve(came)
      }
      const tell = (doc: Doc) => {
        if (doc !== old) done(true)
      }
      const timer = setTimeout(() => done(false), ms)
      waiting.add(tell)
    })
  }
}
