import { Ellipsis, LoaderCircle, TriangleAlert } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import {
  HEADER_MENUS,
  type HeaderItem,
  type HeaderMenu,
} from 'kehikot-module-protocol'
import { whenLeft } from '@/host/surface.ts'
import { CONTROLS_TITLE, FRAME_TITLE, layoutOf, modeFor, pinsFor, sizeOf, type HeaderLayout, type MenuMode, type Trigger } from '@/host/headerOffer.ts'
import { HELP_TITLE } from '@/host/helpMenu.ts'
import { ControlRows } from './HeaderControls.tsx'
import { OverflowSection, OverflowSections, contentClass, onColumnKeys, useColumns, type OverflowPart } from './OverflowColumns.tsx'
import { focusAfter, staysOpen, type Closing, type ModuleMenu, type Pressed, type Pressing } from '@/shared/header.ts'
import { focusIsInModule } from '@/host/headerFocus.ts'
import { carry } from '@/host/carry.ts'
import { DISARM_AFTER_MS } from './Clearing.tsx'
import { IconButton } from './IconButton.tsx'
import { TRIGGER_ICONS } from './HeaderIcons.tsx'
import { MenuGroups, type Pressable, type Said } from './HeaderRow.tsx'
import { PinnedRun } from './PinnedRun.tsx'
import { SignalSlot } from './SignalRun.tsx'
import { FrameRows, toolsSaying, type FrameParts } from './FrameMenu.tsx'
import { helpPart } from './HeaderHelp.tsx'
import { KEYBOARD_RING, modal, returning, useOpen } from './menuFocus.ts'

/**
 * A container's menus: the module's own View, Go and Run, and the host's Container menu.
 *
 * ## What a module declares, the host draws
 *
 * A module says which view switches, toggles, jumps and runs it has
 * (`kehikot.header`, protocol 1.1.0) and stops drawing a toolbar of its own.
 * What it declared is drawn here, in the container's header, as shadcn
 * dropdown menus: a `switch` is a radio group, a `toggle` a checkbox item, a
 * `go` a list of places, a `run` an item that says how it is going. The KIND
 * decides the menu — the rule is `menusOf` in `shared/header.ts` and the table
 * is the protocol's — so every container reads the same: View, Go, Run, Container.
 *
 * A module that declares nothing draws nothing here, and its header is the
 * header it had. An empty menu is not drawn.
 *
 * ## The module owns every bit of state
 *
 * Nothing in this file remembers which option a switch is on or whether a run
 * is busy. A press is sent (`onPress`), the module answers and declares its
 * header again, and the new list arrives as `items`. The rows are keyed by
 * the module's ids, so a re-declaration moves a tick or starts a spinner in
 * the menu that is open rather than drawing it again.
 *
 * What IS held here is the host's: which confirmed run has had its first
 * press, which presses are still out, and the sentence a refused press came
 * back with.
 *
 * ## Open, or closed, after a choice
 *
 * A toggle and a switch leave the menu open: they are settings, somebody may
 * set two, and the tick moves in front of them. A jump and a run close it, as
 * an ordinary shadcn item does — they act on the page the menu is standing
 * over. A run that needs confirming stays open for its second press.
 *
 * ## The keyboard, after a menu closes
 *
 * A press that was sent hands the keyboard to the module's page
 * (`onKeyboard`); Escape, and a press that was not taken, leave focus on the
 * trigger. `focusAfter` in `shared/header.ts` is the rule and has the argument.
 * Focus that comes back to a trigger this way does not raise its tooltip —
 * the label would stand over the top of the module's page, which is what the
 * person closed the menu to look at. Tabbing to a trigger still does.
 *
 * ## Space
 *
 * The header is one row of thirty-two pixels and does not grow one. A
 * container is often 380 pixels wide, so the triggers are words at a small
 * size and nothing else; under 300 pixels they are icons, each twenty-four
 * pixels like every other control in the row; under 220 the three become one
 * "⋯" whose menu has View, Go and Run as labelled sections and the host's
 * Container rows as the last — so that one trigger, not two, stands for
 * everything that did not fit. Folded, a container is a header as wide as it
 * was open, and it offers the same: folding moves nothing. `layoutOf` in
 * `host/headerOffer.ts` is the rule, and every way of drawing comes from it.
 *
 * ## Pinned runs (protocol 1.6.0)
 *
 * A `run` with `pinned: true` is drawn as a 24 px icon button in this same
 * row, left of the menus (`PinnedRun`; `pinnedOf` in `shared/header.ts` is the
 * rule: declaration order, at most four). It takes no height and no new row.
 * Not drawn under `PINNED_BELOW` (360 px of measured container), nor in the
 * icons/merged modes, and then it is a row of the Run menu. One or the other,
 * never both: an action is in one place.
 *
 * Every label is one line, cut with an ellipsis and whole in its `title`.
 * The longest thing a module can say here is the reason a run is disabled,
 * which is a sentence: it is drawn under the row, small, and wraps inside the
 * menu — never in the header.
 *
 * ## A module's words are text, and its icon is a name
 *
 * Labels, groups, results and reasons are a stranger's strings. They are
 * rendered as text nodes and nothing else: never as markup, never as a link,
 * and no URL is opened from one. `icon` is looked up in `HEADER_ICONS`, a
 * fixed table in `HeaderIcons.tsx`, and a name that is not in it draws no icon.
 *
 * ## Where the parts are
 *
 * The rows of a module's menu are `HeaderRow.tsx`, a pinned run is
 * `PinnedRun.tsx`, a module's signal (protocol 2.197.0) is `SignalRun.tsx`, the host's Container menu is `FrameMenu.tsx` and its "?" is
 * `HeaderHelp.tsx`; how every trigger takes and gives back focus is
 * `menuFocus.ts`. Their public names are exported from here too.
 */

export { HEADER_ICONS } from './HeaderIcons.tsx'
export { initials } from './PinnedRun.tsx'
export { FrameMenu, frameEntriesOf, toolsSaying, type FrameParts } from './FrameMenu.tsx'
export { ContainerHelpMenu, helpEntriesOf } from './HeaderHelp.tsx'

/* ------------------------------------------------------------------ *
 * How wide
 * ------------------------------------------------------------------ */

/* The width rule is `host/headerOffer.ts`, with the rest of what decides where an entry goes. */
export { ICONS_BELOW, MERGE_BELOW, PINNED_BELOW, modeFor, type MenuMode } from '@/host/headerOffer.ts'

/**
 * The mode (and whether it is 360 px or wider) for the header this is drawn in, kept as the container is resized.
 *
 * Measured rather than asked of a container query, which is how the header's
 * gaps are closed, because the two narrow modes are not the same elements
 * restyled: three menus become one. An observer is installed only for a
 * header that has module menus, which is a few containers, and it sets state
 * only when the mode changes — a drag across a hundred pixels is one render.
 */
function useMode(anchor: RefObject<HTMLElement | null>, active: boolean): { mode: MenuMode; wide: boolean } {
  const [mode, setMode] = useState<MenuMode>('words')
  const [wide, setWide] = useState(true)
  useLayoutEffect(() => {
    if (!active) return
    const header = anchor.current?.closest<HTMLElement>('.container-grip')
    if (!header) return
    const measure = () => {
      const width = header.offsetWidth || null
      setMode(modeFor(width))
      setWide(pinsFor(width))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watching = new ResizeObserver(measure)
    watching.observe(header)
    return () => watching.disconnect()
  }, [anchor, active])
  return { mode, wide }
}

/* ------------------------------------------------------------------ *
 * The module's menus
 * ------------------------------------------------------------------ */

/** How long the sentence a press came back with stays on its trigger. Long enough to read one. */
export const SAID_FOR_MS = 6000

/** What an agent's press came to, handed down so the container says it happened. See `App.tsx`. */
export interface PressNote {
  /** Counts up, so the same sentence twice is said twice. */
  n: number
  item: string
  text: string
}

/** Full screen on the module's frame: asked from the click, given back on a refused press. */
export interface Surface {
  enter(): Promise<boolean>
  leave(): void
}

/** Nothing of the module's in the row: no trigger of its, no pinned run and no signal. */
function drawsNothing(layout: HeaderLayout, triggers: readonly unknown[]): boolean {
  return triggers.length === 0 && layout.pinned.length === 0 && layout.signal === null
}

export function HeaderMenus({
  items,
  name,
  onPress,
  onKeyboard,
  surface,
  note = null,
  mode: asked,
  pinned: askedPinned,
  layout: given,
  frame,
}: {
  /** What the module last declared. Empty draws nothing at all. */
  items: readonly HeaderItem[]
  /** The module's name, for the sentences somebody reads. */
  name: string
  /**
   * One item chosen. Answers what became of it: taken, or not and why. The
   * caller judges the press against the header as it stands and sends it —
   * `pressing` in `shared/header.ts`.
   */
  onPress(press: Pressing): Promise<Pressed>
  /** Hand the keyboard to the module's page, after a press that closed its menu. Left out, focus stays put. */
  onKeyboard?(): void
  /**
   * Make the module's frame fill the screen (protocol 1.4.0). Used for a `run`
   * item that says `surface: 'fullscreen'`, from this component's own click
   * handler and only for a person's press: an agent's `press_item` is sent by
   * the page without coming through here, so it is an ordinary run.
   */
  surface?: Surface
  /** An agent pressed something here: said on the trigger for a moment. */
  note?: PressNote | null
  /** The mode, when the caller knows it. Left out, the header is measured. */
  mode?: MenuMode
  /** Whether pinned runs are drawn, when the caller knows. Left out, it follows the measured width. */
  pinned?: boolean
  /**
   * Where everything in the header goes (`layoutOf` in `host/headerOffer.ts`), when the caller has
   * worked it out for the whole row — the container does, because the gear and the Container menu are
   * its to draw. Left out, it is worked out here for the module's menus alone.
   */
  layout?: HeaderLayout
  /** The host's Container rows, drawn as the last section of the merged "⋯" when `layout` puts them there. */
  frame?: FrameParts
}) {
  const anchor = useRef<HTMLSpanElement>(null)
  const measured = useMode(anchor, items.length > 0 && given === undefined && (asked === undefined || askedPinned === undefined))
  const mode = given?.mode ?? asked ?? measured.mode
  /* Pinned buttons need words-width AND 360 px of container. */
  const buttons = askedPinned ?? (mode === 'words' && measured.wide)
  const layout = useMemo(() => given ?? layoutOf({ items, frame: [] }, mode, buttons), [given, items, mode, buttons])
  const pinned = layout.pinned
  /* The triggers this draws: the module's, and the "⋯" that holds them. A trigger with only the
     Container rows in it — the Container menu, or a "⋯" with no module menus — is the container's. */
  const triggers = layout.triggers.filter((trigger) => trigger.sections.some((section) => section.kind === 'module'))

  /*
   * The one confirmed run that has had its first press, and what it looked
   * like when it was armed.
   *
   * `Clearing.tsx` has the argument, and this is the same arm: the first
   * press changes what the row says and sends nothing, the second sends, and
   * it comes down on a timer, when the menu closes, and when the item is
   * declared differently — a Commit that went from "3 files" to "4 files"
   * between the two presses is not the commit somebody aimed at. One at a
   * time: two armed rows in one menu is a way to press the wrong one.
   */
  const [armed, setArmed] = useState<{ id: string; as: string } | null>(null)
  const standing = armed ? items.find((item) => item.id === armed.id) : undefined
  const armedStill = armed !== null && standing !== undefined && JSON.stringify(standing) === armed.as
  useEffect(() => {
    if (armed === null) return
    if (!armedStill) {
      setArmed(null)
      return
    }
    const timer = window.setTimeout(() => setArmed(null), DISARM_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [armed, armedStill])

  /* Presses that are out and not yet answered, so a second one is not sent on top. */
  const [pending, setPending] = useState<readonly string[]>([])
  const [said, setSaid] = useState<Said | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    if (!said) return
    const timer = window.setTimeout(() => setSaid(null), SAID_FOR_MS)
    return () => window.clearTimeout(timer)
  }, [said])

  /* An agent's press, said where a person's refusal is said. */
  const noted = note?.n
  useEffect(() => {
    if (!note) return
    const item = items.find((one) => one.id === note.item)
    setSaid({ item: note.item, menu: item ? HEADER_MENUS[item.kind] : 'run', text: note.text, tone: 'noted' })
    /* Only when a new note arrives: `items` changes on every declaration. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noted])

  /* How the open menu closes, and which press said so: an answer to an older press must not speak for a newer one. */
  const closing = useRef<Closing>('dismissed')
  const sent = useRef(0)

  if (drawsNothing(layout, triggers)) return null

  const rows: Pressable = {
    closing,
    keyboard: () => onKeyboard?.(),
    armed: armedStill ? armed.id : null,
    pending,
    said,
    arm: (item) => setArmed({ id: item.id, as: JSON.stringify(item) }),
    disarm: () => setArmed(null),
    press: (item, value, then) => {
      setArmed(null)
      if (pending.includes(item.id)) return
      setPending((was) => [...was, item.id])
      setSaid((was) => (was?.item === item.id ? null : was))
      /* A jump and a run close the menu, and where focus goes then depends on
         what becomes of this press — see `focusAfter`. */
      const nth = ++sent.current
      if (!staysOpen(item.kind)) closing.current = 'pressed'
      /* Full screen FIRST and synchronously, in this click handler: nothing is
         awaited before the request, so the browser still has the person's
         activation, and the press does not wait for it. The press goes either
         way — a webview that refuses element full screen costs the module its
         full screen and nothing else. */
      const full = item.kind === 'run' && item.surface === 'fullscreen' && surface !== undefined
      if (full) {
        const trigger = HEADER_MENUS[item.kind]
        void surface.enter().then((granted) => {
          if (!granted || !mounted.current) return
          /* The person's way out is the browser's (Escape); on it, focus goes
             back to the control that was pressed — this menu's trigger — and
             nothing is sent: the module learns from the size change. */
          whenLeft(() => {
            const box = anchor.current
            const back =
              box?.querySelector<HTMLElement>(`[data-menu="${trigger}"]`) ?? box?.querySelector<HTMLElement>('[data-menu]')
            back?.focus()
          })
        })
      }
      /* Protocol 2.40.0: a copy or an open the run hands the host, started HERE in the person's
         click, before anything is awaited; the press follows, saying what was carried. */
      void carry(item)
        .then((carried) => onPress({ item: item.id, ...(value === undefined ? {} : { value }), ...(carried ? { carried } : {}) }))
        .catch((): Pressed => ({ ok: false, why: `${name} could not be pressed.` }))
        .then((came) => {
          /* Refused: back to the page at once, with the reason on the trigger. */
          if (!came.ok && full) surface.leave()
          if (!came.ok && sent.current === nth && closing.current === 'pressed') closing.current = 'refused'
          if (!mounted.current) return
          setPending((was) => was.filter((id) => id !== item.id))
          then?.(came)
          if (!came.ok) setSaid({ item: item.id, menu: HEADER_MENUS[item.kind], text: came.why, tone: 'refused' })
        })
    },
  }
  const disarm = () => setArmed(null)

  return (
    /* One box for the three, with no gap of its own between them: the words
       carry their own padding, and the header's eight-pixel gap three times
       over is twenty-four pixels the module's name would rather have. */
    <span ref={anchor} className="flex shrink-0 items-center" data-header-menus={mode}>
      {/* The module's signal (protocol 2.197.0), first: at every width and folded (`SignalRun`). */}
      <SignalSlot signal={layout.signal} form={layout.signalForm} rows={rows} said={said} />
      {pinned.map((item) => (
        <PinnedRun key={item.id} item={item} rows={rows} word={said?.item === item.id ? said : null} />
      ))}
      {triggers.map((trigger) => (
        <Menu
          key={trigger.which}
          trigger={trigger}
          mode={mode}
          name={name}
          rows={rows}
          onClosed={disarm}
          word={trigger.which === 'more' ? said : said?.menu === trigger.which ? said : null}
          frame={frame}
        />
      ))}
      {/* The same sentence for somebody who is not looking at the trigger. No box: it takes no room in the row. */}
      <span role="status" aria-live="polite" className="sr-only" data-testid="header-said">
        {said?.text ?? ''}
      </span>
    </span>
  )
}

/** One trigger and its menu: View, Go or Run, or — under 220 px — all three and Container as sections of "⋯". */
function Menu({
  trigger,
  mode,
  name,
  rows,
  onClosed,
  word,
  frame,
}: {
  trigger: Trigger
  mode: MenuMode
  name: string
  rows: Pressable
  onClosed(): void
  word: Said | null
  /** The host's Container rows, for the "⋯" whose last section is Container. */
  frame?: FrameParts
}) {
  const which = trigger.which as HeaderMenu | 'more'
  const menus = trigger.sections.flatMap((section) => (section.kind === 'module' ? [section.menu] : []))
  const framed = frame ? trigger.sections.find((section) => section.kind === 'frame')?.entries ?? null : null
  const controlled = frame?.controls ? trigger.sections.find((section) => section.kind === 'controls')?.controls ?? null : null
  const helped = frame ? trigger.sections.find((section) => section.kind === 'help')?.entries ?? null : null
  const tools = framed ? toolsSaying(frame!.agent, name) : null
  const loud = tools?.loud === true
  const [open, setOpen] = useOpen(onClosed, rows.closing)
  const quiet = useRef(false)
  /* Under 220 px, the "⋯": the module's menus, then Shown, then Container — one under another, or side by side where the window has room. */
  const parts: OverflowPart[] = [
    ...menus.map(
      (menu): OverflowPart => ({
        key: menu.menu,
        kind: 'module',
        size: sizeOf({ kind: 'module', menu }),
        draw: (first) => (
          <OverflowSection name={menu.menu} title={menu.title} first={first}>
            <MenuGroups menu={menu} alone={false} rows={rows} />
          </OverflowSection>
        ),
      }),
    ),
    ...(controlled ? [{ key: 'controls', kind: 'controls' as const, size: controlled.length + 1, draw: (first: boolean) => <ControlRows parts={frame!.controls!} controls={controlled} first={first} /> }] : []),
    ...(helped ? [helpPart(frame!, helped)] : []),
    ...(framed
      ? [
          {
            key: 'frame',
            kind: 'frame' as const,
            size: framed.length + 1,
            draw: (first: boolean) => (
              <OverflowSection name="frame" title={FRAME_TITLE} first={first}>
                <FrameRows parts={frame!} entries={framed} />
              </OverflowSection>
            ),
          },
        ]
      : []),
  ]
  const columns = useColumns(open && which === 'more', parts.length)
  const busy = menus.some((menu) => menu.busy)
  const failed = !busy && menus.some((menu) => menu.failed)
  const title = which === 'more' ? 'Menus' : menus[0]!.title
  const Glyph = which === 'more' ? Ellipsis : TRIGGER_ICONS[which]
  const why = failed ? failedWhy(menus) : ''
  const state = busy ? ' — running' : failed ? ` — the last run failed${why ? `: ${why}` : ''}` : ''
  const at = where(menus)
  const titles = [
    ...menus.map((menu) => menu.title.toLowerCase()),
    ...(controlled ? [CONTROLS_TITLE.toLowerCase()] : []),
    ...(helped ? [HELP_TITLE.toLowerCase()] : []),
    ...(framed ? [FRAME_TITLE.toLowerCase()] : []),
  ]
  const hint =
    which === 'more'
      ? `${name}'s menus: ${titles.join(', ')}${at ? ` — ${at}` : ''}${state}${loud ? `. ${tools!.hint}` : ''}`
      : which === 'view'
        ? `view: what ${name} shows`
        : which === 'go'
          ? `go: jump to a place in ${name}${at ? ` — ${at}` : ''}`
          : `run: what ${name} can do${state}`

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <IconButton
          size="default"
          label={`${which === 'more' ? 'menus' : title.toLowerCase()} of ${name}${state}${loud ? ` — tools ${tools!.state}` : ''}`}
          about={hint}
          said={open ? null : word}
          quiet={quiet}
          side="bottom"
          align="end"
          data-menu={which}
          data-tools={loud ? 'loud' : undefined}
          data-run={busy ? 'busy' : failed ? 'failed' : undefined}
          /* A word keeps its own width in a folded header: squared to eighteen pixels by the dense
             rule in `index.css`, "View" spilled its letters over "Run" beside it. */
          data-chip={mode === 'words' ? '' : undefined}
          {...modal}
          /* `pointer-events-auto` because the container is not, and the press
             is stopped before the grid reads it as the start of a drag — both
             as every control in this header does; see `ContainerHeader.tsx`. */
          className={
            mode === 'words'
              ? `${failed ? 'text-destructive hover:text-destructive' : busy ? 'text-foreground' : 'text-muted-foreground hover:text-foreground data-[state=open]:text-foreground'} data-[state=open]:bg-accent pointer-events-auto relative h-6 shrink-0 cursor-default px-1.5 text-xs font-normal ${KEYBOARD_RING}`
              : `text-foreground data-[state=open]:bg-accent pointer-events-auto relative size-6 shrink-0 cursor-default p-0 ${KEYBOARD_RING}`
          }
          onMouseDown={(event) => event.stopPropagation()}
        >
          {mode === 'words' ? (
            <>
              {title}
              {/* A dot in the corner, not a glyph after the word: a run
                  going busy must not widen the trigger and push letters off
                  the module's name for as long as a compile takes. */}
              {busy || failed ? (
                <span
                  className={`ring-card absolute top-0.5 right-0 rounded-full ${failed ? 'size-2 ring-2' : 'size-1.5 ring-1'} ${failed ? 'bg-destructive' : 'bg-foreground animate-pulse'}`}
                  aria-hidden
                />
              ) : null}
            </>
          ) : busy ? (
            <LoaderCircle className="size-3 motion-safe:animate-spin" aria-hidden />
          ) : failed ? (
            <TriangleAlert className="text-destructive size-3" aria-hidden />
          ) : (
            <>
              <Glyph className="size-3" aria-hidden />
              {/* The Container trigger's dot, for tools nobody has connected, comes into "⋯" with its rows. */}
              {loud ? <span className="bg-foreground ring-card absolute top-0.5 right-0.5 size-1.5 rounded-full ring-1" aria-hidden /> : null}
            </>
          )}
        </IconButton>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="end"
        className={contentClass(columns, 'max-w-64 min-w-44')}
        data-menu-content={which}
        onKeyDownCapture={columns > 1 ? onColumnKeys : undefined}
        onCloseAutoFocus={(event) => {
          const to = focusAfter(rows.closing.current, focusIsInModule(document.activeElement))
          rows.closing.current = 'dismissed'
          if (to === 'trigger') return returning(quiet)
          /* Not Radix's return to the trigger: the module has the keyboard, or is given it. */
          event.preventDefault()
          if (to === 'module') rows.keyboard()
        }}
      >
        {which === 'more' ? (
          <OverflowSections parts={parts} columns={columns} />
        ) : (
          menus.map((menu) => (
            <DropdownMenuGroup key={menu.menu} data-section={menu.menu}>
              <MenuGroups menu={menu} alone={menu.count === 1} rows={rows} />
            </DropdownMenuGroup>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The current-state part of each Go item's label — the words after the first
 * " · ", where a module folds in where it is now ("Sessions · ◆ name ·
 * background") — for the trigger's tooltip. Empty when no label has one.
 */
export function where(menus: readonly ModuleMenu[]): string {
  const said: string[] = []
  for (const menu of menus) {
    if (menu.menu !== 'go') continue
    for (const group of menu.groups) {
      for (const item of group.items) {
        const at = item.label.indexOf(' · ')
        const rest = at < 0 ? '' : item.label.slice(at + 3).trim()
        if (rest) said.push(rest)
      }
    }
  }
  return said.join('; ')
}

/** The short reason a failed run gave, for the trigger's tooltip: its label and its result. */
export function failedWhy(menus: readonly ModuleMenu[]): string {
  const said: string[] = []
  for (const menu of menus) {
    for (const group of menu.groups) {
      for (const item of group.items) {
        if (item.kind === 'run' && item.state === 'failed') said.push(item.result ? `${item.label} — ${item.result}` : item.label)
      }
    }
  }
  return said.join('; ')
}
