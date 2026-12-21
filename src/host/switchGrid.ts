import type { Framing, Rect } from './framing.ts'
import type { Told } from './glide.ts'

/**
 * Where each page was SEEN on the kehikko being left: the pages that were
 * shown and placed, by module. A page that was hidden is not here, and is
 * free to be resized for where it is going while nobody can see it.
 */
export function seenAt(framings: readonly Framing[]): Map<string, Rect> {
  const seen = new Map<string, Rect>()
  for (const one of framings) if (one.shown && one.rect) seen.set(one.module.id, one.rect)
  return seen
}

/**
 * The pages as drawn while they are held: each one that was seen stays where
 * it was, and every other one is hidden — at its NEW place, so it is laid out
 * at its final size before it is shown. Everything else about a page (its
 * context, its filters, whether it is away) is the live one: only where it is
 * drawn waits.
 */
export function held(framings: readonly Framing[], seen: ReadonlyMap<string, Rect> | null, told: ReadonlyMap<string, Told> | null = null): readonly Framing[] {
  if (!seen) return framings
  return framings.map((one) => {
    const was = seen.get(one.module.id)
    /* And what it is told beside the context, as it was when the switch began (`toldAt`, `host/glide.ts`):
       the context is held with the pages, and a page told the kehikko arriving's prompt or filters with
       the kehikko left's context was told twice, the first time something that was never so. */
    const kept = told?.get(one.module.id)
    const now = kept ? { ...one, ...kept } : one
    return was ? { ...now, rect: was, shown: true } : { ...now, shown: false }
  })
}

/**
 * The layout of the incoming kehikko as one string: where every container's
 * body is, and how tall the grid is. Two frames with the same string are two
 * frames in which nothing moved.
 */
export function layoutOf(root: ParentNode | null): string | null {
  if (!root) return null
  const parts: string[] = []
  for (const body of root.querySelectorAll<HTMLElement>('[data-body]')) {
    const box = body.getBoundingClientRect()
    parts.push(`${body.dataset.body}:${Math.round(box.left)},${Math.round(box.top)},${Math.round(box.width)},${Math.round(box.height)}`)
  }
  return parts.join(' ')
}

/** Where a still copy keeps which container each copied one was. */
export const LEFT_MODULE = 'data-left-module'

/** The attributes a still copy must not carry: ids, and every hook something else finds a container by. */
const NOT_COPIED = ['id', 'data-module', 'data-body', 'data-tour', 'data-frame', 'data-activity-flash', 'data-start-layout']

/**
 * A still copy of the kehikko being left, to keep on screen while the next is
 * prepared. Its chrome only — the pages are not inside the grid — so the
 * pages held where they were show through its hollow bodies as they did
 * through the real ones.
 *
 * It is a picture, not a second canvas: `inert` and hidden from readers, so
 * nothing in it takes a click, a Tab or a screen reader's attention, and
 * stripped of ids and of every attribute something else looks a container up
 * by — the tour's stops, the Inbox's go-to-place, the corner handles' owners
 * — so nothing finds the copy instead of the real one.
 */
export function stillCopy(grid: Element): HTMLElement {
  const copy = grid.cloneNode(true) as HTMLElement
  for (const element of [copy, ...copy.querySelectorAll('*')]) {
    /* Under a name nothing else looks for: which container this was, for a glide to take it out (`host/glide.ts`). */
    const module = element.getAttribute('data-module')
    if (module !== null) element.setAttribute(LEFT_MODULE, module)
    for (const name of NOT_COPIED) element.removeAttribute(name)
  }
  copy.setAttribute('data-outgoing', '')
  copy.setAttribute('aria-hidden', 'true')
  copy.setAttribute('inert', '')
  copy.classList.remove('in-motion')
  return copy
}

/**
 * Whether the change from `before` to `after` folds or unfolds a container
 * that is in both: what the grid animates whoever asked for it. Anything else
 * that changed with it — the heights its column-mates are granted — is part
 * of the same fold and glides with it.
 */
export function foldsOnlyChanged(
  before: readonly { i: string; collapsed?: boolean; tiled?: boolean }[],
  after: readonly { i: string; collapsed?: boolean; tiled?: boolean }[],
): boolean {
  /* A tile made or restored glides as a fold does. */
  const state = (one: { collapsed?: boolean; tiled?: boolean }) => (one.collapsed ? 'folded' : one.tiled ? 'tile' : 'open')
  const was = new Map(before.map((one) => [one.i, state(one)]))
  return after.some((one) => was.has(one.i) && was.get(one.i) !== state(one))
}
