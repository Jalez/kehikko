import { keepOptionMenu } from './OptionRow.tsx'
import { Ellipsis, LoaderCircle, TriangleAlert } from 'lucide-react'
import { useRef } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuTrigger } from '@/components/ui/dropdown-menu.tsx'
import { type HeaderMenu } from 'kehikot-module-protocol'
import { CONTROLS_TITLE, FRAME_TITLE, sizeOf, type MenuMode, type Trigger } from '@/host/headerOffer.ts'
import { HELP_TITLE } from '@/host/helpMenu.ts'
import { ControlRows } from './HeaderControls.tsx'
import { OverflowSection, OverflowSections, contentClass, onColumnKeys, useColumns, type OverflowPart } from './OverflowColumns.tsx'
import { focusAfter, type ModuleMenu } from '@/shared/header.ts'
import { focusIsInModule } from '@/host/headerFocus.ts'
import { IconButton } from './IconButton.tsx'
import { TRIGGER_ICONS } from './HeaderIcons.tsx'
import { MenuGroups, type Pressable, type Said } from './HeaderRow.tsx'
import { FrameRows, toolsSaying, type FrameParts } from './FrameMenu.tsx'
import { helpPart } from './HeaderHelp.tsx'
import { KEYBOARD_RING, modal, returning, useOpen } from './menuFocus.ts'

type MenuProps = {
  trigger: Trigger
  mode: MenuMode
  name: string
  rows: Pressable
  onClosed(): void
  word: Said | null
  /** The host's Container rows, for the "⋯" whose last section is Container. */
  frame?: FrameParts
}

function useMenu({ trigger, frame, name, rows, onClosed }: MenuProps) {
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

  return { tools, which, title, state, hint, open, setOpen, quiet, loud, busy, failed, Glyph, columns, menus, parts }
}

/** One trigger and its menu: View, Go or Run, or — under 220 px — all three and Container as sections of "⋯". */
export function Menu(props: MenuProps) {
  const { rows } = props
  const menu = useMenu(props)
  const { open, setOpen, columns, which, quiet, parts, menus } = menu
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      {menuTrigger(props, menu)}

      <DropdownMenuContent onEscapeKeyDown={keepOptionMenu}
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

function menuTrigger({ mode, name, word }: MenuProps, stateOfMenu: ReturnType<typeof useMenu>) {
  const { tools, which, title, state, hint, open, quiet, loud, busy, failed, Glyph } = stateOfMenu
  return (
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
  )
}
