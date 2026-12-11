import { footerShape } from './footer.ts'
import { headerPosting, NOTHING_POSTED } from './header.ts'

/**
 * Whether the page posts what is declared on its open kehikko (`POST /host/headers`), decided by what
 * the server uses of it (#548).
 *
 * The server holds a posting for `read_canvas` and `press_item`: which items each container offers, of
 * which kind, the code location and the web address. A footer's readout (a `text` item's words, a
 * `meter`'s value) is what a module shows the person, and some re-declare it every second. A readout
 * changing alone used to be posted every 15 s, all day, telling the server nothing it acts on. Now a
 * posting is made when its key moves (`postingKey`: everything but the readouts) and when the stream
 * reopened and the server may have forgotten it (`again`). Each posting carries the readouts as they
 * are then, so `read_canvas` says what a readout said at the last change of the kehikko's offers.
 */
export function postingKey(kehikko: number, declaredHere: string, footedHere: string, location: string | null, address: string | null): string {
  const base = headerPosting(kehikko, declaredHere, location, address)
  return footedHere === '[]' ? base : JSON.stringify([kehikko, base, footerShape(footedHere)])
}

/** What this page last posted, by key: `take` says whether a posting with this key is made now. */
export class PostingGate {
  #last = NOTHING_POSTED

  take(key: string, again = false): boolean {
    if (!again && key === this.#last) return false
    this.#last = key
    return true
  }
}
