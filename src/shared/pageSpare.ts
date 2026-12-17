import type { FrameFacts } from './frameReload.ts'

/**
 * Whether this host may load a module's page again by itself, for an update, while it is on screen.
 *
 * Every window that has the page is asked, and judges by this; the update waits while one says no, or
 * does not answer. What is typed in a page is invisible from outside it, so a page the person has used
 * since it loaded is asked whether anything would be lost (`kehikot.unsaved`, protocol 2.196.0), and
 * one that does not say is left alone until they leave its kehikko. Never lose typed text.
 */

/** How long a page is left alone after the person was last in it. */
export const LEFT_ALONE_MS = 3 * 60_000

/** How long a page gets to say whether a reload would lose anything. */
export const UNSAVED_ANSWER_MS = 1_500

export interface SpareFacts extends FrameFacts {
  /** Since the person was last in it; null when they have not been since it loaded. */
  sinceMs: number | null
  /** The window is in the background: hidden, or another program has the keyboard. */
  away: boolean
  /** What the page says a reload would lose; null when it did not say. */
  unsaved: boolean | null
}

/** `spare`: it may be loaded again. `in-use`: not now. `unsaved`: it holds something, or may and does not say. */
export const PAGE_SAYS = ['spare', 'in-use', 'unsaved'] as const
export type PageSays = (typeof PAGE_SAYS)[number]

/** Whether the person is done with it for now, before the page itself is asked anything. */
export function inUse(facts: Omit<SpareFacts, 'unsaved'>): boolean {
  if (!facts.framed) return false
  if (facts.large || facts.focused || facts.running) return true
  return !facts.away && facts.sinceMs !== null && facts.sinceMs < LEFT_ALONE_MS
}

export function pageSays(facts: SpareFacts): PageSays {
  if (!facts.framed) return 'spare'
  if (inUse(facts)) return 'in-use'
  if (facts.unsaved === true) return 'unsaved'
  /* A document that never answered the host is under its cover: nothing was typed in it. */
  return facts.used && facts.greeted && facts.unsaved !== false ? 'unsaved' : 'spare'
}

/** What every window that was asked comes to: one that did not answer is in use. */
export function together(said: readonly (PageSays | null)[]): PageSays {
  if (said.some((one) => one === null || one === 'in-use')) return 'in-use'
  return said.includes('unsaved') ? 'unsaved' : 'spare'
}
