import { landedWaitFor, type Landing as Landed } from 'kehikot-module-protocol'

import { pendingDecision } from '../shared/pendingDecision.ts'
import { conversationOf, type Entry } from '../shared/inbox.ts'
import type { Landing } from './presses.ts'

/**
 * Go to it (protocol 2.120.0): the person can also open a question in its conversation. The Inbox's
 * press takes the person there. The host goes to the item's place as for any item (`goToPlace.ts`),
 * tells the module which item with a fresh token (`kehikot.opened` with `go`), and waits for the page to
 * say where it put the person (`kehikot.landed`). Then — only then — the entries of that conversation
 * that were open AT THE PRESS are put away as gone to (`Inbox.went`), each while it is still the one
 * captured. A question that arrives after the press, a page that landed nowhere (`none`), and a go that
 * never reached the page clear nothing. Nothing is ever typed into the conversation.
 *
 * Pure but for the clock and the random token, which are passed in for the tests.
 */

export { goesToConversation } from '../shared/conversationPrompt.ts'

/** What the press captured: each eligible entry of the conversation, with the `entered` each had then. */
export interface Captured {
  module: string
  id: string
  entered: number
}

export const captured = (entries: readonly Entry[], entry: Entry): Captured[] =>
  conversationOf(entries, entry).filter(one => !pendingDecision(one)).map((one) => ({ module: one.module, id: one.id, entered: one.entered }))

/** A token for one press: letters, digits, `-` and `_`, as `openedSchema.go` takes it. Never reused. */
export function goToken(random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)): string {
  const bytes = random(new Uint8Array(12))
  let out = 'go_'
  for (const byte of bytes) out += 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[byte & 63]
  return out
}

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
 * How long to wait, and what silence means, is the protocol's (`landedWaitFor`, of the page's protocol package):
 * a page before 2.120.0 cannot answer, so its silence is taken as having opened the conversation and its entries
 * are cleared. A page that can answer is waited for as long, and saying nothing in that time clears NOTHING — the
 * person may not have seen the question. No other number or version check lives in the host.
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
  protocol: string | null | undefined = null,
): Landing & { cancel(): void } {
  const { waitMs, silenceIsLanded } = landedWaitFor(typeof protocol === 'string' ? protocol : '')
  let settled = false
  const settle = (landed: Landed | 'silent', why: string) => {
    if (settled) return
    settled = true
    timers.cancel(timer)
    const clears = landed !== 'none' && !(landed === 'silent' && !silenceIsLanded) && keys.length > 0
    if (clears) clear(keys)
    done({ landed, why, cleared: clears })
  }
  const timer = timers.set(() => settle('silent', ''), waitMs)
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

/**
 * What the person is told of a go that did not reach its question, or null when it did, or when its page is from before
 * it could say. Their question still waits for them, so the line says so: without it they read whichever
 * conversation is on screen as the one they went to.
 */
export const missedSaid = ({ landed, cleared, why }: GoneTo, who: string): string | null =>
  cleared || (landed !== 'none' && landed !== 'silent') ? null : `${why || `${who} did not say it opened the conversation.`} It still waits for you.`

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

/** Begin before the Inbox can receive the key that starts a handoff. */
export function trackLandingKeys(): void {
  if (typeof window !== 'undefined') listen(window)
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
