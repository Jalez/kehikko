import { driver, type AllowedButtons, type Driver, type PopoverDOM } from 'driver.js'
import { GOT_THIS, TOUR_CLASS } from '@/host/tour.ts'
import type { Side, Align } from '@/host/tour.ts'
/** One popover, as the guide wants it drawn. */
export interface TourView {
  /** Changes when what is shown changes; the same key is not drawn twice. */
  key: string
  element: HTMLElement
  title: string
  body: string
  side?: Side
  align?: Align
  /** `wait`: no dimming, the page usable; `show`: dimmed, the element inert. */
  mode: 'wait' | 'show'
  progress: string | null
  /** One more line under the words (the headers shown for the tour). */
  note?: string
  /** The stop lights the example's four corners instead of cutting it out. */
  corners?: boolean
  /** The forward button's words, when there is one. */
  next?: string
  back?: boolean
  /** The "I've got this" box. */
  gotThis: boolean
  onNext(): void
  onBack(): void
  /** "I've got this", ✕. */
  onPause(): void
}

export interface Drawer {
  show(view: TourView): void
  hide(): void
}

/**
 * Stop a just-drawn popover taking focus. driver.js focuses the first thing
 * it can in the popover, synchronously, right after `onPopoverRender`; for a
 * waiting step that would close the menu the person just opened. Each
 * focusable's `focus` is a no-op until the current task has finished.
 */
function holdFocus(elements: Iterable<HTMLElement>): void {
  const held: HTMLElement[] = []
  for (const element of elements) {
    Object.defineProperty(element, 'focus', { value: () => {}, configurable: true, writable: true })
    held.push(element)
  }
  queueMicrotask(() => {
    for (const element of held) delete (element as { focus?: unknown }).focus
  })
}

/** The drawer: driver.js, one popover at a time through `highlight`. */
export function driverDrawer(root: Document = document): Drawer {
  let tour: Driver | null = null
  let settle: ReturnType<typeof setTimeout> | undefined
  const reduced = root.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

  return {
    show(view) {
      tour ??= driver({
        popoverClass: TOUR_CLASS,
        animate: !reduced,
        smoothScroll: !reduced,
        allowClose: true,
        /* Escape and the arrows are the guide's (`onKey`): Escape pauses. */
        allowKeyboardControl: false,
        overlayClickBehavior: 'none',
        overlayColor: 'black',
        overlayOpacity: 0.45,
        stagePadding: 4,
        stageRadius: 8,
        showProgress: false,
      })
      root.documentElement.dataset.tourMode = view.mode
      if (view.corners) root.documentElement.dataset.tourCorners = ''
      else delete root.documentElement.dataset.tourCorners
      const buttons: AllowedButtons[] = [...(view.next ? (['next'] as const) : []), ...(view.back ? (['previous'] as const) : []), 'close']
      tour.highlight({
        element: view.element,
        disableActiveInteraction: view.mode === 'show',
        /* A menu opening grows into place: measure again once the move to it
           has finished (a refresh during the move measures the old element). */
        onHighlighted: () => {
          clearTimeout(settle)
          settle = setTimeout(() => tour?.refresh(), 120)
        },
        popover: {
          title: view.title,
          description: view.body,
          side: view.side,
          align: view.align,
          showButtons: buttons,
          nextBtnText: view.next ?? 'Next',
          prevBtnText: 'Back',
          closeBtnLabel: view.gotThis ? 'Pause the tour' : 'Close',
          onNextClick: () => view.onNext(),
          onPrevClick: () => view.onBack(),
          onCloseClick: () => view.onPause(),
          onPopoverRender: (popover) => renderPopover(root, view, popover),
        },
      })
      /* driver.js puts `driver-active` on the body once, when it starts; it
         is what switches the page's pointer events off. */
      if (view.mode === 'wait') root.body.classList.remove('driver-active')
      else root.body.classList.add('driver-active')
    },
    hide() {
      clearTimeout(settle)
      tour?.destroy()
      tour = null
      delete root.documentElement.dataset.tourMode
      delete root.documentElement.dataset.tourCorners
    },
  }
}

function renderPopover(root: Document, view: TourView, popover: PopoverDOM) {
  popover.wrapper.dataset.tourStep = view.key.split(':')[0]
  if (view.progress) {
    /* driver.js leaves the footer's buttons as they were when it
       hides the footer; shown again for the progress, each is
       shown only if this view has it. */
    popover.footer.style.display = 'flex'
    popover.progress.style.display = 'block'
    popover.progress.textContent = view.progress
    popover.nextButton.style.display = view.next ? 'block' : 'none'
    popover.previousButton.style.display = view.back ? 'block' : 'none'
  }
  if (view.note) {
    const note = root.createElement('p')
    note.className = 'tour-note'
    note.textContent = view.note
    popover.description.append(note)
  }
  if (view.gotThis) {
    const label = root.createElement('label')
    label.className = 'tour-got-this'
    const box = root.createElement('input')
    box.type = 'checkbox'
    box.dataset.tourGotThis = ''
    box.addEventListener('change', () => {
      if (box.checked) view.onPause()
    })
    const words = root.createElement('span')
    words.textContent = GOT_THIS
    label.append(box, words)
    popover.wrapper.append(label)
  }
  if (view.mode === 'wait') {
    holdFocus([...popover.wrapper.querySelectorAll<HTMLElement>('button, input, a[href]'), view.element])
  }
}
