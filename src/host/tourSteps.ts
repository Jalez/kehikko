/** What the app knows that decides whether a waiting step is done. */
export interface Facts {
  /** A project somebody picked is open — not the home folder a fresh host opens by itself. */
  project: boolean
  /** How many projects there are besides that home folder: the menu's words differ when there are some to pick. */
  projects: number
  /** A space is chosen (or "All spaces"). The name is the older one, for a top-level space. */
  epic: boolean
  /** Spaces inside the chosen space are picked. The name is the older one. */
  parts: boolean
  /** A kehikko in this project has at least one container on it. */
  kehikko: boolean
}

/**
 * Whether a project somebody picked is open. The home folder a fresh host opens
 * by itself is flagged `home` and is not one — the host writes nothing under
 * it, so the tour's project step waits until the person picks a folder (the
 * picker clears the flag, even when the folder picked is their home).
 */
export function projectPicked(projectId: number | null, project: { home?: boolean } | null | undefined): boolean {
  return projectId !== null && !project?.home
}

export const NO_FACTS: Facts = { project: false, projects: 0, epic: false, parts: false, kehikko: false }

export type Side = 'top' | 'right' | 'bottom' | 'left'
export type Align = 'start' | 'center' | 'end'

export interface TourFrame {
  /** What it points at, in order of preference: the first that finds an element on screen. */
  selectors: readonly string[]
  title: string
  body: string | ((facts: Facts) => string)
  side?: Side
  align?: Align
}

/** Help shows progress before the tour is loaded. Keep its order here and the frames in the tour window. */
export const TOUR_ORDER = [
  'project', 'space', 'sub-space', 'kehikko', 'project-bar',
  'space-bar', 'sub-space-bar', 'kehikko-bar', 'kehikko-skills', 'pinned',
  'modules', 'header', 'fold', 'frame', 'menus',
  'corners', 'inbox', 'updates', 'settings', 'help',
] as const

/** Where it points after "I'll explore myself": the same place, for the same reason. */
export const EXPLORING: TourFrame = {
  selectors: ['[data-tour="help"]'],
  title: 'Explore away',
  body: 'The tour is in the Help menu whenever you want it, and so is the introduction.',
  side: 'bottom',
  align: 'end',
}

export type StepKind = 'wait' | 'show'

export interface TourStep {
  id: string
  kind: StepKind
  /** A waiting step: has the person done what it asks? */
  done?(facts: Facts): boolean
  /** A waiting step the person may move past without doing it: the button's words. */
  pass?: string
  /**
   * Points into the one example container the tour uses (`pickExample`).
   * `header`: at its header, which the tour makes visible first; `corners`:
   * at its four corner handles.
   */
  example?: 'header' | 'corners'
  frames: readonly TourFrame[]
}

/** Is this step done? A waiting step by the facts; an explanation never is (it is shown or left out). */
export function isDone(step: TourStep, facts: Facts): boolean {
  return step.kind === 'wait' && step.done !== undefined && step.done(facts)
}

export function bodyOf(frame: TourFrame, facts: Facts): string {
  return typeof frame.body === 'function' ? frame.body(facts) : frame.body
}

/**
 * Is this element drawn: not hidden, and — where there is layout — with a
 * size. `layout: false` is for a DOM that measures nothing (a test). Behind a
 * modal window (`aria-hidden` on everything else) counts as not drawn: the
 * tour then points into the window instead.
 */
export function onScreen(element: Element | null, layout = true): element is HTMLElement {
  if (!element || typeof (element as HTMLElement).getBoundingClientRect !== 'function') return false
  if (element.closest('[hidden], [aria-hidden="true"]')) return false
  const style = element.ownerDocument.defaultView?.getComputedStyle(element)
  if (style && (style.display === 'none' || style.visibility === 'hidden')) return false
  if (!layout) return true
  const rect = element.getBoundingClientRect()
  return rect.width > 0 && rect.height > 0
}

/** The element a frame points at now, or null when none of its selectors finds one on screen. */
export function resolveFrame(frame: TourFrame, root: ParentNode = document, layout = true): HTMLElement | null {
  for (const selector of frame.selectors) {
    let found: NodeListOf<Element>
    try {
      found = root.querySelectorAll(selector)
    } catch {
      /* A selector this engine does not know (`:has` in an old one). */
      continue
    }
    for (const element of found) if (onScreen(element, layout)) return element as HTMLElement
  }
  return null
}

/** The frame of a step shown now, with its element — the first, most specific, that is on screen. */
export function frameOf(
  step: TourStep,
  root: ParentNode = document,
  layout = true,
): { frame: TourFrame; index: number; element: HTMLElement } | null {
  for (const [index, frame] of step.frames.entries()) {
    const element = resolveFrame(frame, root, layout)
    if (element) return { frame, index, element }
  }
  return null
}

/**
 * Is a stop that points into the example container one the tour can make? Judged
 * from the page, not from where the tour stands: the example is marked, and the
 * headers shown, only while one of these stops is up, yet the stops BEFORE them
 * (the top bar's) must count them in their "n of m" and walk on to them.
 * Hidden headers count (the tour shows them); a control the container does not
 * have does not.
 */
export function exampleHas(step: TourStep, root: ParentNode, layout: boolean): boolean {
  const example = pickExample(root, layout)
  if (!example) return false
  const prefix = `[${EXAMPLE_ATTR}]`
  return step.frames.some((frame) =>
    frame.selectors.some((selector) => {
      if (!selector.startsWith(prefix)) return false
      try {
        return example.querySelector(`:scope${selector.slice(prefix.length)}`) !== null
      } catch {
        return false
      }
    }),
  )
}

/** The class every tour popover carries, which `index.css` themes with the app's own tokens. */
export const TOUR_CLASS = 'kehikot-tour'

/** What the first header stop adds when the tour has switched the headers on. */
export const HEADERS_NOTE = 'Headers are shown for the tour; they’ll hide again afterwards.'

/** The attribute that marks the grid item the tour uses as its example. */
export const EXAMPLE_ATTR = 'data-tour-example'

/** Is all of this element in the window? Unmeasured (all zero) counts as in. */
export function inView(element: Element, view: Window | null = element.ownerDocument.defaultView): boolean {
  const rect = element.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return true
  const height = view?.innerHeight || 0
  const width = view?.innerWidth || 0
  if (!height || !width) return true
  return rect.top >= 0 && rect.left >= 0 && rect.bottom <= height && rect.right <= width
}

/**
 * The container the header, fold, Container, menus and corner stops all point at: an
 * unfolded one that is drawn, whose header has menus (and a Container menu), the
 * one in the window before one that is not. Null when no container is
 * unfolded: those stops are then left out.
 */
export function pickExample(root: ParentNode = document, layout = true): HTMLElement | null {
  let best: { item: HTMLElement; score: number } | null = null
  for (const item of root.querySelectorAll<HTMLElement>('.react-grid-item')) {
    const module = item.querySelector('[data-module]')
    const header = module?.querySelector<HTMLElement>('header.container-grip')
    if (!module || !header) continue
    if (header.dataset.dense === 'true' || item.querySelector('[data-collapsed]')) continue
    if (!onScreen(item, layout)) continue
    const menus = module.querySelector('[data-header-menus]') ? 1 : 0
    const frame = module.querySelector('[data-menu="frame"]') ? 1 : 0
    const score = menus * 8 + frame * 4 + (inView(item) ? 1 : 0)
    if (!best || score > best.score) best = { item, score }
  }
  return best?.item ?? null
}
