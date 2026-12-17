import { cloneElement, useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type ReactElement, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip.tsx'

/**
 * A label for a control that has no room for one.
 *
 * ## Why every control on this host has one
 *
 * The strip is thirty-two pixels tall and its controls are mostly icons,
 * because the design intent is that the host is almost absent while somebody is
 * working inside a module. An icon with no label is the cost of that, and it is
 * a real cost: a plus sign in a corner is a guess, and a person who guesses
 * wrong on a button that makes something has to undo it.
 *
 * The `title` attribute was doing this job and doing it badly. It appears after
 * a delay the person cannot change, it is styled by the operating system rather
 * than the page, it is invisible to touch entirely, and — the part that matters
 * — it does not appear on keyboard focus, so the one group of people who most
 * need the label are the ones who never see it. Radix's tooltip opens on focus
 * as well as hover, and it is the same component everywhere.
 *
 * The trigger is `asChild`, so this wraps a control rather than replacing it,
 * and the control keeps its own `aria-label`. The tooltip is not the accessible
 * name: a tooltip that has to be hovered to be read is not a name a screen
 * reader can rely on, and the two say the same thing anyway.
 *
 * ## `disableHoverableContent`, and the tooltip that would not go away
 *
 * The one non-default on this component, and it is a bug fix rather than a
 * preference. In focus mode a container's header is revealed by hovering the
 * top of the container and hidden again when the pointer leaves — see the
 * essay in `index.css`. A tooltip opened on one of those header controls used
 * to stay on screen after the header had faded out from under it: a floating
 * sentence over the canvas, anchored to something invisible, with nothing to
 * press to dismiss it. That is what the person who owns this host reported.
 *
 * The obvious explanation is wrong, and it is worth writing down because it is
 * the one anybody would reach for. The header is not unmounted — it is faded
 * with `opacity: 0` and taken out of hit-testing with `pointer-events: none`
 * — so the natural guess is that the trigger never received a `pointerleave`.
 * It does. Instrumenting the button (`dev/tooltips.mjs` grew out of this)
 * shows `pointerout` and `pointerleave` both arriving on the way out, and the
 * tooltip staying open for as long as you like afterwards.
 *
 * What keeps it open is Radix's hoverable content. By default a tooltip may be
 * hovered — so that you can select the text in it, or reach a link — and to
 * make that possible Radix does not close on `pointerleave`. It installs a
 * grace-area polygon spanning the gap between the trigger and the content, and
 * dismisses on the first subsequent `pointermove` that lands outside it. The
 * dismissal is therefore owed to a FUTURE pointer event.
 *
 * On this canvas that event frequently never comes. The thing immediately
 * below a container's header is the module's own page, in an iframe on another
 * origin, and a document receives no pointer events at all once the pointer is
 * inside one — the same fact that makes `moving` necessary in `Frames.tsx`.
 * So the person moves off the header into the module they were reading, the
 * header fades, the grace area is never re-evaluated, and the label is stranded
 * on screen until something unrelated happens to move the pointer over the host
 * again. It is not a focus-mode bug so much as a bug focus mode makes constant:
 * with headers drawn, the tooltip is at least still attached to something you
 * can see.
 *
 * `disableHoverableContent` closes on `pointerleave` and owes nothing to a
 * later event. What it costs is the ability to hover into the tooltip, and
 * these tooltips are one short phrase naming an icon — there is nothing in one
 * to reach for, no link and nothing worth selecting.
 *
 * It is deliberately set here, on the Tooltip itself, rather than on a
 * provider: this component is what every control on the canvas and in the strip
 * goes through, so setting it here covers all of them, and a provider somewhere
 * up the tree would be a rule enforced at a distance from the only file that
 * has the argument for it.
 *
 * The keyboard path is untouched by this and was never broken — `:focus-within`
 * reveals the header too, and focus and blur are events the trigger receives
 * directly whatever the pointer is doing. `dev/tooltips.mjs` measures all four
 * cases, including the two that would be zero if a fix had simply stopped the
 * tooltips opening at all.
 */
export function Hint({
  children,
  side = 'bottom',
  align = 'center',
  label,
  quiet,
  said,
  className,
}: {
  children: ReactElement
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  label: ReactNode
  /**
   * The one focus it does not open for: a menu handing focus back to its trigger as it closes (`returning` in
   * `menuFocus.ts`). Nobody asked what the trigger is — they have just used it. Marking the focus event as handled
   * is how a Radix handler is told to stand down. A trigger can say the same of itself, with `data-quiet-focus`.
   */
  quiet?: MutableRefObject<boolean>
  /**
   * A sentence nobody hovered for: a press that was not taken says why here, the tooltip standing open while it is
   * set (the header's transient word, rather than a row under the header or a toast over the canvas). Absent: an
   * ordinary tooltip; null: none being said now.
   */
  said?: { text: ReactNode; tone?: string } | null
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState<DOMRect | null>(null)
  const element = useRef<HTMLElement | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pointerDown = useRef(false)
  const close = useRef(() => {})
  close.current = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    setOpen(false)
  }
  const show = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (shownNow && shownNow !== close) shownNow.current()
    shownNow = close
    setOpen(true)
  }
  const controlled = said !== undefined
  const shown = (controlled && said !== null) || open
  /* Where the control is, read as it opens, so the tooltip is put beside it. */
  useLayoutEffect(() => {
    if (shown && element.current) setAt(element.current.getBoundingClientRect())
  }, [shown])
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
    if (shownNow === close) shownNow = null
  }, [])
  useEffect(() => {
    if (!open) {
      if (shownNow === close) {
        shownNow = null
        closedAt = performance.now()
      }
      return
    }
    /* Radix closes its tooltip on a scroll that moves the trigger; so does this one. */
    const scrolled = (event: Event) => {
      if (element.current && event.target instanceof Node && event.target.contains(element.current)) close.current()
    }
    window.addEventListener('scroll', scrolled, { capture: true })
    return () => window.removeEventListener('scroll', scrolled, { capture: true })
  }, [open])

  /* The control's own ref, kept, beside ours: React reads a ref callback by identity. */
  const own = (children.props as { ref?: Ref<HTMLElement> }).ref
  const ownRef = useRef(own)
  ownRef.current = own
  const ref = useCallback((node: HTMLElement | null) => {
    element.current = node
    const theirs = ownRef.current
    if (typeof theirs === 'function') theirs(node)
    else if (theirs) (theirs as MutableRefObject<HTMLElement | null>).current = node
  }, [])

  const child = children.props as Record<string, ((event: never) => void) | undefined>
  const trigger = cloneElement(children, {
    ref,
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      child.onPointerEnter?.(event as never)
      if (event.pointerType === 'touch' || pointerDown.current) return
      if (timer.current) clearTimeout(timer.current)
      /* Radix's skip: moving from one control to the next opens the next at once. */
      if (performance.now() - closedAt < SKIP_DELAY) return show()
      timer.current = setTimeout(show, OPEN_DELAY)
    },
    onPointerLeave: (event: PointerEvent<HTMLElement>) => {
      child.onPointerLeave?.(event as never)
      close.current()
    },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      child.onPointerDown?.(event as never)
      close.current()
      pointerDown.current = true
      document.addEventListener('pointerup', () => (pointerDown.current = false), { once: true })
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      child.onClick?.(event as never)
      close.current()
    },
    onFocus: (event: FocusEvent<HTMLElement>) => {
      child.onFocus?.(event as never)
      /* Also a trigger that marks itself (`data-quiet-focus`): focus handed back as a dialog closes. */
      if (event.defaultPrevented || pointerDown.current) return
      if (quiet?.current || (event.currentTarget as HTMLElement).dataset.quietFocus !== undefined) return
      show()
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      child.onBlur?.(event as never)
      close.current()
    },
  } as Partial<unknown>)

  /*
   * ## Why Radix's tooltip is drawn only while it is open
   *
   * Radix's tooltip is about a dozen components per control — a provider, a root, a popper and its anchor, a slot, a
   * presence — and the page has dozens of these controls on the strip and in every container's header. Wrapped around
   * the control, all of them were drawn again on every render of whatever held it: dragging one container drew about
   * nine hundred components a frame, most of them tooltips nobody was looking at (`dev/perf/renders.mjs`).
   *
   * So the control is drawn alone, always in the same place in the tree — arming a tooltip around it would make it a
   * new element, and a focused button that is made again loses the focus — and the tooltip is drawn beside it only
   * while it is open: Radix's own, anchored to an empty box laid exactly over the control. The box is in the body, not
   * beside the control: a container on the grid is moved by a transform, and a `fixed` box under one is placed from
   * the container's corner and not the window's, so every container's tooltips stood off by where it was. The opening and closing
   * Radix's trigger did is done on the control here, the same way: after the delay while the pointer stays (at once
   * when another tooltip has just closed), at once on focus unless the pointer is down or the focus is quiet, closed by
   * a leave, a press, a click, a blur or a scroll, and Escape through Radix's content.
   */
  return (
    <>
      {trigger}
      {shown && at ? (
        <Tooltip disableHoverableContent open onOpenChange={(next) => (next ? show() : close.current())}>
          {createPortal(
            <TooltipTrigger asChild>
              <span aria-hidden style={{ position: 'fixed', left: at.left, top: at.top, width: at.width, height: at.height, pointerEvents: 'none' }} />
            </TooltipTrigger>,
            document.body,
          )}
          <TooltipContent side={side} align={align} className={className} data-word={said?.tone}>
            {said ? said.text : label}
          </TooltipContent>
        </Tooltip>
      ) : null}
    </>
  )
}

/* Radix's own timings on this host (`TooltipProvider` in `components/ui/tooltip.tsx`, the strip's in `Bar.tsx`). */
const OPEN_DELAY = 400
const SKIP_DELAY = 300
/* The one tooltip open on the page, and when the last one closed: one at a time, as Radix's provider keeps them. */
let shownNow: MutableRefObject<() => void> | null = null
let closedAt = -Infinity
