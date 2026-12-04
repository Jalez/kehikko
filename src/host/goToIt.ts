import { LANDED_WAIT_MS, type Landing as Landed } from 'kehikot-module-protocol'

import { conversationOf, threadOf, type Entry } from '../shared/inbox.ts'
import { isHostEntry } from '../shared/hostIds.ts'
import { compareVersions } from '../shared/worksWith.ts'
import type { Landing } from './presses.ts'

/**
 * Go to it (protocol 2.120.0): a module's question is answered in its conversation, and the Inbox's
 * press takes the person there. The host goes to the item's place as for any item (`goToPlace.ts`),
 * tells the module which item with a fresh token (`kehikot.opened` with `go`), and waits for the page to
 * say where it put the person (`kehikot.landed`). Then — only then — the entries of that conversation
 * that were open AT THE PRESS are put away as gone to (`Inbox.went`), each while it is still the one
 * captured. A question that arrives after the press, a page that landed nowhere (`none`), and a go that
 * never reached the page clear nothing. Nothing is ever typed into the conversation.
 *
 * Pure but for the clock and the random token, which are passed in for the tests.
 */

/** Whether an entry is a module's question that Go to it takes the person to: asked, in a conversation, not the host's. */
export const goesToConversation = (entry: Entry): boolean =>
  entry.state === 'attention' && entry.question !== undefined && threadOf(entry) !== null && !isHostEntry(entry)

/** What the press captured: every open entry of the conversation, with the `entered` each had then. */
export interface Captured {
  module: string
  id: string
  entered: number
}

export const captured = (entries: readonly Entry[], entry: Entry): Captured[] =>
  conversationOf(entries, entry).map((one) => ({ module: one.module, id: one.id, entered: one.entered }))

/** A token for one press: letters, digits, `-` and `_`, as `openedSchema.go` takes it. Never reused. */
export function goToken(random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)): string {
  const bytes = random(new Uint8Array(12))
  let out = 'go_'
  for (const byte of bytes) out += 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[byte & 63]
  return out
}

/** The protocol that brought `kehikot.landed`: a page built on it answers a go, so its silence is not an answer. */
export const LANDING_PROTOCOL = '2.120.0'

/**
 * How long the host waits for `kehikot.landed` from a page that speaks it (`LANDING_PROTOCOL` or newer), in ms. Longer
 * than the most a page waits for its conversation to come on screen before it says `none` — the agent kit's
 * `LAND_WITHIN_MS`, 4 s — with a second for the reply to arrive: a page that lands at 3.9 s is heard. The protocol's
 * `LANDED_WAIT_MS` (1.5 s) is shorter than that wait; it is kept only for a page before 2.120.0, which cannot answer.
 */
export const SPOKEN_LANDING_WAIT_MS = 5000

/** Whether a module's build speaks the landing (its protocol package `LANDING_PROTOCOL` or newer). Unknown is older. */
export const speaksLanding = (protocol: string | null | undefined): boolean =>
  typeof protocol === 'string' && /^\d+\.\d+\.\d+/.test(protocol) && compareVersions(protocol, LANDING_PROTOCOL) >= 0

/** What became of one Go to it: where the page landed (or `silent`: it said nothing in time), and whether its entries were cleared. */
export interface GoneTo {
  landed: Landed | 'silent'
  why: string
  cleared: boolean
}

/**
 * One press of Go to it, waiting for its page. `landing` is handed to the frame (`Presses.opened`);
 * `settle` runs once: on the page's reply, or when the wait is over with none. `clear` is called with what
 * was captured when the page landed on the question or in the conversation; never after `none`.
 *
 * Silence depends on the page (`speaks`): one before 2.120.0 cannot answer, so after `LANDED_WAIT_MS` it is
 * taken as having opened the conversation and its entries are cleared. One that speaks the landing is waited
 * for `SPOKEN_LANDING_WAIT_MS`, and saying nothing in that time clears NOTHING — the person may not have seen
 * the question.
 */
export function waitForLanding(
  keys: readonly Captured[],
  clear: (keys: readonly Captured[]) => void,
  done: (gone: GoneTo) => void = () => undefined,
  timers: { set: (run: () => void, ms: number) => unknown; cancel: (timer: unknown) => void } = {
    set: (run, ms) => setTimeout(run, ms),
    cancel: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  },
  token: string = goToken(),
  speaks = false,
): Landing & { cancel(): void } {
  let settled = false
  const settle = (landed: Landed | 'silent', why: string) => {
    if (settled) return
    settled = true
    timers.cancel(timer)
    const clears = landed !== 'none' && !(landed === 'silent' && speaks) && keys.length > 0
    if (clears) clear(keys)
    done({ landed, why, cleared: clears })
  }
  const timer = timers.set(() => settle('silent', ''), speaks ? SPOKEN_LANDING_WAIT_MS : LANDED_WAIT_MS)
  return {
    go: token,
    heard: (landed, why) => settle(landed, why),
    /* The go did not reach the page (it is restarting, or gone): nothing is cleared, nothing waited for. */
    cancel: () => {
      if (settled) return
      settled = true
      timers.cancel(timer)
    },
  }
}

/* ---- the keyboard: focus only once the key that pressed Go is let go ---- */

/** Keys held down in the host's own document now. A key held inside a module's frame is that frame's, and not seen here. */
const held = new Set<string>()
let listening = false

function listen(target: Pick<Window, 'addEventListener'> | null): void {
  if (listening || !target) return
  listening = true
  target.addEventListener('keydown', (event) => void held.add((event as KeyboardEvent).code || (event as KeyboardEvent).key), true)
  target.addEventListener('keyup', (event) => void held.delete((event as KeyboardEvent).code || (event as KeyboardEvent).key), true)
  target.addEventListener('blur', () => held.clear())
}

/**
 * Run `focus` once no key is held in the host's document — at once when none is — so the Enter or the
 * chord that pressed Go never reaches the conversation it lands in (where it could accept a permission
 * dialog). Gives up waiting after `most` ms, and then does not focus at all.
 */
export function focusWhenReleased(focus: () => void, target: (Pick<Window, 'addEventListener' | 'removeEventListener'>) | null = typeof window === 'undefined' ? null : window, most = 3000): void {
  listen(target)
  if (held.size === 0 || !target) {
    focus()
    return
  }
  const started = Date.now()
  const up = () => {
    if (held.size !== 0) return
    target.removeEventListener('keyup', up, true)
    if (Date.now() - started <= most) focus()
  }
  target.addEventListener('keyup', up, true)
}

/** For the tests: forget what is held. */
export const releaseAll = (): void => held.clear()
