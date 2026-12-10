import { sameView, type Origin, type Place } from '../shared/jump.ts'

/**
 * The page's Back and Forward: the places this page has shown, in the order it showed them.
 *
 * A place is what `sameView` says one is — the project, the kehikko and the space, at any depth (the root, the
 * whole project, the same as any other). Every way of arriving counts, because the history is asked of the place
 * the page shows and not of who moved it: the person's crumbs, pickers and pins, an Inbox go, an agent's jump. An
 * agent's jump and a go from the Inbox are a step of their own even when only the step or what is picked changed
 * (`moved` with `force`), so Back undoes exactly one of them; that step before is also what the jump's mark says
 * and what its Go back goes to (`shared/jump.ts`). There is no second way back.
 *
 * Each step keeps the details of the place as last seen there (what was picked, the step, the canvas's scroll,
 * what things were called), so Back restores them; a change of only those changes the step, not the history.
 *
 * Held in memory by one page, never stored: a reload starts it again, and another window has its own. Pure, so
 * the page (`app/usePlaceHistory.ts`) and the tests share it.
 */
export interface PlaceHistory {
  readonly entries: readonly Origin[]
  /** The step the page stands on; -1 before the first place is seen. */
  readonly at: number
}

export const NO_HISTORY: PlaceHistory = { entries: [], at: -1 }

/** How many steps are kept; the oldest go first. */
export const HISTORY_STEPS = 100

const samePicks = (a: readonly string[] | undefined, b: readonly string[] | undefined) => [...(a ?? [])].sort().join('+') === [...(b ?? [])].sort().join('+')

/** The same place with the same details: nothing a step would tell apart. */
export function sameDetails(a: Place, b: Place): boolean {
  return sameView(a, b) && a.step === b.step && samePicks(a.selection, b.selection) && samePicks(a.spacePicked, b.spacePicked)
}

/** The step the page stands on, or null before the first. */
export function current(history: PlaceHistory): Origin | null {
  return history.entries[history.at] ?? null
}

/** The step Back goes to, or null at the first. */
export function previous(history: PlaceHistory): Origin | null {
  return history.at > 0 ? (history.entries[history.at - 1] ?? null) : null
}

/** Whether Back (-1) or Forward (+1) has somewhere to go. */
export function canStep(history: PlaceHistory, by: -1 | 1): boolean {
  const to = history.at + by
  return history.at >= 0 && to >= 0 && to < history.entries.length
}

/** The history standing one step back or forward, or null at that end. The page goes there itself. */
export function stepped(history: PlaceHistory, by: -1 | 1): PlaceHistory | null {
  return canStep(history, by) ? { entries: history.entries, at: history.at + by } : null
}

/** A step's details written over, where it is: what was picked, the step, the scroll as seen now. */
function rewritten(history: PlaceHistory, index: number, seen: Origin): PlaceHistory {
  const was = history.entries[index]!
  const next: Origin = { ...seen, ...(seen.scroll ?? was.scroll ? { scroll: seen.scroll ?? was.scroll } : {}) }
  return { entries: history.entries.map((one, i) => (i === index ? next : one)), at: history.at }
}

/** A new step after the one stood on: what was ahead of it is gone, as a browser's Forward is after a new page. */
function pushed(history: PlaceHistory, seen: Origin): PlaceHistory {
  const entries = [...history.entries.slice(0, history.at + 1), seen].slice(-HISTORY_STEPS)
  return { entries, at: entries.length - 1 }
}

/**
 * The page shows `seen`. Another place is a new step; the same place rewrites the step's details. `force`: a
 * step even when only the details differ (an agent's jump, an Inbox go), but never when nothing does.
 */
export function arrived(history: PlaceHistory, seen: Origin, force = false): PlaceHistory {
  const here = current(history)
  if (!here) return { entries: [seen], at: 0 }
  if (!sameView(here.place, seen.place)) return pushed(history, seen)
  if (force && !sameDetails(here.place, seen.place)) return pushed(history, seen)
  return rewritten(history, history.at, seen)
}

/**
 * A go from `from` that ended at `to`, as the code that made it knows it: `from` is how the place was left (its
 * scroll, its picks), `to` where it landed. The page may already have shown `to` (an Inbox go moves in a render
 * of its own): then it is the step stood on, and only `from` is written into the step before it.
 */
export function moved(history: PlaceHistory, from: Origin, to: Origin, force = false): PlaceHistory {
  const here = current(history)
  const before = previous(history)
  if (here && before && sameView(here.place, to.place) && !sameView(from.place, to.place) && sameView(before.place, from.place)) {
    return rewritten(rewritten(history, history.at, to), history.at - 1, from)
  }
  return arrived(arrived(history, from), to, force)
}

/** The history once a go to step `at` landed at `seen`: the step says where it is now, in what is left of it. */
export function landed(history: PlaceHistory, at: number, seen: Origin): PlaceHistory {
  if (!history.entries[at]) return arrived(history, seen)
  return rewritten({ entries: history.entries, at }, at, seen)
}

/**
 * Where the history stands once a go from step `from` stopped short at `seen`: back on `from` when nothing moved,
 * else on wherever it got to, as a new step after `from`.
 */
export function stoppedShort(history: PlaceHistory, from: number, seen: Origin): PlaceHistory {
  const left = history.entries[from]
  const base: PlaceHistory = { entries: history.entries, at: left ? from : history.at }
  return arrived(base, seen)
}

/**
 * Back and Forward on the keyboard: ⌘[ and ⌘] on a Mac, Ctrl+[ and Ctrl+] elsewhere — the browsers' own. By the
 * key, so a layout that types `[` with Option still has it, or by its place on the keyboard (`code`) when nothing
 * else is held. Never with Shift (⌘⇧[ is a tab's), and never the Inbox's Alt+Shift+N or Pin's Alt+Shift+P.
 */
export function historyChord(event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac: boolean): -1 | 1 | null {
  const held = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (!held || event.shiftKey) return null
  if (event.key === '[' || (!event.altKey && event.code === 'BracketLeft')) return -1
  if (event.key === ']' || (!event.altKey && event.code === 'BracketRight')) return 1
  return null
}

/** The chords as the host writes them in a tooltip, and as `aria-keyshortcuts` says them. */
export function historyChordSaid(mac: boolean): { back: string; forward: string; backAria: string; forwardAria: string } {
  return mac
    ? { back: '⌘[', forward: '⌘]', backAria: 'Meta+[', forwardAria: 'Meta+]' }
    : { back: 'Ctrl+[', forward: 'Ctrl+]', backAria: 'Control+[', forwardAria: 'Control+]' }
}
