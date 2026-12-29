/** The kehikko a step lands on (‹ is -1, › is 1), wrapping; null when there is nothing else to go to. */
export function steppedTo<T extends { id: number }>(order: readonly T[], openId: number | null, by: -1 | 1): T | null {
  const n = order.length
  if (n === 0) return null
  const at = order.findIndex((one) => one.id === openId)
  if (at < 0) return order[0]!
  if (n === 1) return null
  return order[(at + by + n) % n]!
}

/**
 * The order the reel steps through, held. It is the menu's (`ordered` in `Canvases.tsx`), taken again when the set of
 * kehikot or the menu's sort changes, or when the menu closes (not as it opens: the reel would move behind it) — but NOT when only a visit moves one up: the menu's
 * default sort is Recent, so the kehikko just stepped to would jump to the front and › would only ever go back and
 * forth between two.
 */
export function heldOrder(was: { sort: string; ids: readonly number[] } | null, sort: string, now: readonly number[], retake: boolean): { sort: string; ids: readonly number[] } {
  const same = was !== null && was.sort === sort && was.ids.length === now.length && now.every((id) => was.ids.includes(id))
  return same && !retake ? was : { sort, ids: [...now] }
}

/** The chord: Alt+Shift+[ for the previous kehikko, Alt+Shift+] for the next (by `code`, so a Mac's Option dead keys do not matter). */
export const REEL_CHORD = { previous: 'Alt+Shift+[', next: 'Alt+Shift+]', previousMac: '⌥⇧[', nextMac: '⌥⇧]' } as const

/**
 * Which step a key press is, or null. Alt+Shift with the bracket keys: next to the Inbox's Alt+Shift+N and Pin's
 * Alt+Shift+P, and never history's ⌘[ / ⌘] or Ctrl+[ / Ctrl+] (no Alt, no Shift there).
 */
export function reelChord(event: Pick<KeyboardEvent, 'code' | 'altKey' | 'shiftKey' | 'ctrlKey' | 'metaKey'>): -1 | 1 | null {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return null
  if (event.code === 'BracketLeft') return -1
  if (event.code === 'BracketRight') return 1
  return null
}

/** The words: the arrows' and neighbours' names, and what a screen reader is told when the kehikko changes. */
export const reelSaid = {
  previous: (name: string) => `Previous kehikko: ${name}`,
  next: (name: string) => `Next kehikko: ${name}`,
  current: (name: string) => `Current kehikko: ${name}`,
  none: 'No other kehikko to switch to',
  moved: (name: string) => `Now on kehikko ${name}`,
}

/** A burst can travel several stops under sustained pressure. Ignore its coasting tail
 * until a fresh push, reversal or pause. One large packet can never skip a stop. */
export function footerGesture() {
  let last = -Infinity
  let direction = 0
  let distance = 0
  let peak = 0
  let previous = 0
  let stepped = false
  return (dx: number, time: number): -1 | 1 | null => {
    const size = Math.abs(dx)
    const by = dx > 0 ? 1 : -1
    if (time - last > 150 || by !== direction || (stepped && size > previous * 1.6 && size >= 10)) {
      distance = peak = 0
      stepped = false
    }
    last = time
    direction = by
    previous = size
    peak = Math.max(peak, size)
    if (stepped && size < peak * 0.85) {
      distance = 0
      return null
    }
    distance += size
    if (distance < (stepped ? 160 : 48)) return null
    distance = 0
    stepped = true
    return by
  }
}
