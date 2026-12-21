import type { Drawer, TourView } from './tourDrawer.ts'
export type { Drawer, TourView } from './tourDrawer.ts'

import { TOUR_ROWS_CLASS } from '@/shared/appearance.ts'
import { appearance } from '@/host/appearanceStore.ts'
import {
  bodyOf,
  firstUndone,
  frameOf,
  EXAMPLE_ATTR, HEADERS_NOTE,
  inView,
  pickExample,
  PAUSED,
  resolveFrame,
  shownExplanations,
  stepIndex, TOUR_STEPS,
  waitProgress, type Facts, type TourFrame
} from '@/host/tour.ts'
import { driverDrawer } from './tourDrawer.ts'

export { driverDrawer } from './tourDrawer.ts'

/**
 * The guided tour, run. The steps and the rules for which is shown are
 * `src/host/tour.ts`; this is the part that watches the page and draws.
 *
 * `Guide` holds where the tour is and decides what to show; a `Drawer` draws
 * it. The drawer is driver.js (MIT, framework-free, pinned exactly in
 * `package.json`), dressed by `.kehikot-tour` in `index.css` in the app's own
 * tokens. A test hands the guide a drawer that records instead.
 *
 * ## Waiting without getting in the way
 *
 * A waiting step points at a control the person is meant to PRESS, and the
 * press opens a menu or a window the tour then points into. driver.js
 * normally dims the page and switches pointer events off everywhere but the
 * one element; for a waiting step the drawer turns both off
 * (`data-tour-mode="wait"` on <html>, `driver-active` taken off the body), and
 * stops the popover taking focus — a Radix menu closes when focus leaves it.
 * The explanations after are ordinary driver.js: dimmed, Next and Back.
 *
 * The guide re-reads the page whenever it changes (a MutationObserver, only
 * while the tour runs) and the app's facts whenever they change (`refresh`),
 * so it follows the person: a menu opened, a window closed, a project chosen.
 */

export interface GuideOptions {
  /** What the app knows now: is a project open, an epic chosen, a kehikko made. */
  facts(): Facts
  /** The tour moved to this step: remember it. */
  onStep(step: string): void
  /** Paused at this step ("I've got this", Escape, ✕). */
  onPause(step: string): void
  /** The last explanation's Done. */
  onFinish(): void
  root?: Document
  /** False where nothing is measured (a test): every element counts as drawn. */
  layout?: boolean
  drawer?: Drawer
  /** How long the explanations wait for a just-made kehikko's containers to be drawn, in ms. */
  patience?: number
  /** How long the page is let settle after a change before it is read again, in ms. */
  settle?: number
}

type Mode = 'idle' | 'tour' | 'note'

export class Guide {
  private at = 0
  private mode: Mode = 'idle'
  private note: TourFrame | null = null
  private shown: string | null = null
  private direction: 1 | -1 = 1
  private patientUntil = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private watch: MutationObserver | null = null
  /** The headers were switched on by the tour (focus mode taken off the page, not the setting). */
  private headersShown = false
  /** The step that says the headers are shown for the tour: the first header stop after they were switched on. */
  private noteStep: string | null = null
  private example: HTMLElement | null = null
  private readonly root: Document
  private readonly layout: boolean
  private readonly drawer: Drawer

  constructor(private readonly options: GuideOptions) {
    this.root = options.root ?? document
    this.layout = options.layout ?? true
    this.drawer = options.drawer ?? driverDrawer(this.root)
  }

  /** The step the tour is at, while it runs. */
  get step(): string | null {
    return this.mode === 'tour' ? (TOUR_STEPS[this.at]?.id ?? null) : null
  }

  get running(): Mode {
    return this.mode
  }

  /**
   * Start, or pick up. `from` null starts at the first step not already done;
   * a step's id picks up there (and moves on at once if it has been done
   * since).
   */
  start(from: string | null): void {
    const facts = this.options.facts()
    const resumed = stepIndex(from)
    this.mode = 'tour'
    this.note = null
    this.direction = 1
    this.patientUntil = 0
    this.go(resumed >= 0 ? resumed : firstUndone(facts, 0))
    this.listen()
    this.render()
  }

  /** Point at Help with a note — after a pause, or "I'll explore myself" — until Got it, or Help is opened. */
  point(frame: TourFrame): void {
    this.restoreHeaders()
    this.mode = 'note'
    this.note = frame
    this.listen()
    this.render()
  }

  /** The facts changed, or something else the guide cannot see: read everything again. */
  refresh(): void {
    this.schedule()
  }

  /** "I've got this", Escape, ✕: remember the step, and say where to pick it up. */
  pause(): void {
    if (this.mode !== 'tour') return
    const step = TOUR_STEPS[this.at]
    if (step) this.options.onPause(step.id)
    this.point(PAUSED)
  }

  /** Take everything down without recording anything (the page is going). */
  stop(): void {
    this.mode = 'idle'
    this.note = null
    this.shown = null
    clearTimeout(this.timer)
    this.watch?.disconnect()
    this.watch = null
    this.root.defaultView?.removeEventListener('keydown', this.onKey, true)
    this.root.defaultView?.removeEventListener('pagehide', this.onLeave)
    this.restoreHeaders()
    this.example?.removeAttribute(EXAMPLE_ATTR)
    this.example = null
    this.drawer.hide()
  }

  /** Move on from a waiting step without doing it: "Skip for now", "Next". */
  pass(): void {
    if (this.mode !== 'tour') return
    this.direction = 1
    this.go(this.at + 1)
    this.render()
  }

  next(): void {
    if (this.mode !== 'tour') return
    const shown = shownExplanations(this.root, this.layout)
    const after = shown.find((index) => index > this.at)
    if (after === undefined) return this.finish()
    this.direction = 1
    this.go(after)
    this.render()
  }

  back(): void {
    if (this.mode !== 'tour') return
    const shown = shownExplanations(this.root, this.layout)
    const before = shown.filter((index) => index < this.at).at(-1)
    if (before === undefined) return
    this.direction = -1
    this.go(before)
    this.render()
  }

  private finish(): void {
    this.options.onFinish()
    this.stop()
  }

  private go(index: number): void {
    const from = TOUR_STEPS[this.at]
    this.at = index
    const to = TOUR_STEPS[index]
    if (!to) return
    /* Off the waiting steps and onto the explanations: a kehikko made a
       moment ago is still drawing its containers. */
    if (to.kind === 'show' && from?.kind === 'wait') this.patientUntil = Date.now() + (this.options.patience ?? 1500)
    this.options.onStep(to.id)
  }

  private listen(): void {
    if (!this.watch) {
      const View = this.root.defaultView
      if (View && 'MutationObserver' in View) {
        this.watch = new View.MutationObserver(() => this.schedule())
        this.watch.observe(this.root.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['aria-hidden', 'hidden', 'data-state', 'disabled'],
        })
      }
      this.root.defaultView?.addEventListener('keydown', this.onKey, true)
      this.root.defaultView?.addEventListener('pagehide', this.onLeave)
    }
  }

  private noteOf(id: string, header: boolean): string | undefined {
    if (!this.headersShown || !header) return undefined
    this.noteStep ??= id
    return this.noteStep === id ? HEADERS_NOTE : undefined
  }

  private readonly onLeave = () => this.restoreHeaders()

  /**
   * Headers hidden (Settings › Appearance says they reveal) come back for the
   * stops that point at one. Only a class on <html> is touched (`index.css`),
   * so the person's own setting is never changed, only not shown for a while.
   */
  private showHeaders(): void {
    const html = this.root.documentElement
    if (this.headersShown || appearance.get().rows === 'always') return
    html.classList.add(TOUR_ROWS_CLASS)
    this.headersShown = true
  }

  /** Hide them again as the setting says: take the class off. */
  private restoreHeaders(): void {
    this.noteStep = null
    if (!this.headersShown) return
    this.headersShown = false
    this.root.documentElement.classList.remove(TOUR_ROWS_CLASS)
  }

  /** The example container for the explanations: marked, scrolled to, its header shown when the step points at it. */
  private prepare(step: (typeof TOUR_STEPS)[number]): void {
    const wanted = step.kind === 'show' && step.example !== undefined
    if (!wanted) {
      this.restoreHeaders()
      return
    }
    const kept = this.example && this.example.isConnected && pickExample(this.root, this.layout) === this.example
    const pick = kept ? this.example : pickExample(this.root, this.layout)
    if (pick !== this.example) {
      this.example?.removeAttribute(EXAMPLE_ATTR)
      this.example = pick
      pick?.setAttribute(EXAMPLE_ATTR, '')
    }
    if (!pick) {
      this.restoreHeaders()
      return
    }
    if (step.example === 'header') this.showHeaders()
    else this.restoreHeaders()
    if (!inView(pick, this.root.defaultView) && typeof pick.scrollIntoView === 'function') {
      pick.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }

  private schedule(wait = this.options.settle ?? 40): void {
    if (this.mode === 'idle') return
    clearTimeout(this.timer)
    // kehikot-polling: allow redraws the tour step after the page settles, while the tour runs; no request
    this.timer = setTimeout(() => this.render(), wait)
  }

  /** Is a menu or a window open? Escape and the arrows are theirs then. */
  private modalOpen(): boolean {
    return this.root.querySelector('[role="menu"], [role="dialog"]:not(.driver-popover), [role="alertdialog"]') !== null
  }

  private readonly onKey = (event: KeyboardEvent) => {
    if (this.mode === 'idle' || this.modalOpen()) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (this.mode === 'tour') this.pause()
      else this.stop()
      return
    }
    const step = TOUR_STEPS[this.at]
    if (this.mode !== 'tour' || step?.kind !== 'show') return
    if (event.key === 'ArrowRight') this.next()
    if (event.key === 'ArrowLeft') this.back()
  }

  /* As a press outside it, not Escape: Escape gives focus back to the
     menu's trigger, which raises its tooltip under the next step. */
  private shutMenu(): void {
    if (!this.root.querySelector('[role="menu"]')) return
    const View = this.root.defaultView
    if (!View) return
    /* Read, and taken off, by the menu as it closes (`dropdown-menu.tsx`). */
    this.root.documentElement.setAttribute('data-tour-shut', '')
    setTimeout(() => this.root.documentElement.removeAttribute('data-tour-shut'), 1000)
    this.root.body.dispatchEvent(new View.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse' }))
  }

  private hide(): void {
    if (this.shown === null) return
    this.shown = null
    this.drawer.hide()
  }

  private render(): void {
    clearTimeout(this.timer)
    if (this.mode === 'note') return this.renderNote()
    if (this.mode !== 'tour') return
    const facts = this.options.facts()
    const step = TOUR_STEPS[this.at]
    if (!step) return this.finish()
    this.prepare(step)

    if (step.kind === 'wait') {
      const want = firstUndone(facts, facts.project ? this.at : 0)
      if (want !== this.at) {
        /* Done inside a menu that stays open (a new epic is made in the epic
           menu, which then shows the list again): shut it, so the next step's
           control is not behind it. */
        if (want > this.at) this.shutMenu()
        this.direction = 1
        this.go(want)
        return this.render()
      }
      const found = frameOf(step, this.root, this.layout)
      /* Between one window and the next nothing may be on screen: wait. */
      if (!found) return this.hide()
      const waits = step.pass
      return this.draw({
        key: `${step.id}:${found.index}:${bodyOf(found.frame, facts)}`,
        element: found.element,
        title: found.frame.title,
        body: bodyOf(found.frame, facts),
        side: found.frame.side,
        align: found.frame.align,
        mode: 'wait',
        progress: waitProgress(step),
        next: waits,
        back: false,
        gotThis: true,
        onNext: () => this.pass(),
        onBack: () => {},
        onPause: () => this.pause(),
      })
    }

    const found = frameOf(step, this.root, this.layout)
    if (!found) {
      if (Date.now() < this.patientUntil) {
        this.hide()
        return this.schedule(Math.max(50, this.patientUntil - Date.now()))
      }
      /* Not on screen: the next one that is, in the direction of travel. */
      const shown = shownExplanations(this.root, this.layout)
      const onward = this.direction === 1 ? shown.find((index) => index > this.at) : shown.filter((index) => index < this.at).at(-1)
      const other = onward ?? shown.find((index) => index > this.at)
      if (other === undefined) return this.finish()
      this.go(other)
      return this.render()
    }
    const shown = shownExplanations(this.root, this.layout)
    const position = shown.indexOf(this.at)
    const last = position === shown.length - 1
    this.draw({
      key: `${step.id}:${found.index}`,
      element: found.element,
      title: found.frame.title,
      note: this.noteOf(step.id, step.example === 'header'),
      corners: step.example === 'corners',
      body: bodyOf(found.frame, facts),
      side: found.frame.side,
      align: found.frame.align,
      mode: 'show',
      progress: `${position + 1} of ${shown.length}`,
      next: last ? 'Done' : 'Next',
      back: position > 0,
      gotThis: true,
      onNext: () => this.next(),
      onBack: () => this.back(),
      onPause: () => this.pause(),
    })
  }

  private renderNote(): void {
    const frame = this.note
    /* Help opened: the note has done its job. */
    if (!frame || this.root.querySelector('[data-help-menu]')) return this.stop()
    const element = resolveFrame(frame, this.root, this.layout)
    /* Behind a window still open (paused from inside one): shown once it closes. */
    if (!element) return this.hide()
    this.draw({
      key: `note:${frame.title}`,
      element,
      title: frame.title,
      body: bodyOf(frame, this.options.facts()),
      side: frame.side,
      align: frame.align,
      mode: 'wait',
      progress: null,
      next: 'Got it',
      back: false,
      gotThis: false,
      onNext: () => this.stop(),
      onBack: () => {},
      onPause: () => this.stop(),
    })
  }

  private last: HTMLElement | null = null

  private draw(view: TourView): void {
    if (this.shown === view.key && this.last === view.element && view.element.isConnected) return
    this.shown = view.key
    this.last = view.element
    this.drawer.show(view)
  }
}
