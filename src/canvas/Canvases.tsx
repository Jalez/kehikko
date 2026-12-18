import { Bot, ChevronUp, Copy, LayoutGrid, LayoutTemplate, Settings } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button.tsx'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import type { Canvas } from '@/shared/canvases.ts'
import { fetchKehikkoSettings, onKehikkoSettingsChanged, openKehikkoSettings } from '@/host/kehikkoSettingsClient.ts'
import { primaryLine } from '@/shared/kehikkoSettings.ts'
import { duplicateKehikko, openSaveLayout } from '@/host/onboardingClient.ts'
import { kehikkoVisitKey, ordered } from '@/shared/pickerOrder.ts'
import { usePickerSort, useVisits } from '@/host/pickerStore.ts'
import { Hint } from './Hint.tsx'
import { SortSwitch } from './SortSwitch.tsx'
import { AddItem, armedSelect, NoOthers, Remove, removeKey, renameKey, RowButton } from './Menu.tsx'
import { MenuRow } from './MenuRow.tsx'

/**
 * The project's kehikot in the kehikko menu's order: the person's sort (Recent or A to Z) over their visits. The
 * menu draws this list, and the footer's reel (`KehikkoReel.tsx`) steps through it.
 */
export function useKehikkoOrder(canvases: readonly Canvas[]): { listed: Canvas[]; sort: string } {
  const sort = usePickerSort('kehikot')
  const visits = useVisits()
  const listed = ordered(canvases, sort, (one) => one.name, (one) => (one.key === undefined || one.project === null ? undefined : visits.kehikot[kehikkoVisitKey(one.project, one.key)]))
  return { listed, sort }
}

/**
 * What the open kehikko's primary agent is, in the menu's words (`primaryLine`): read for THAT kehikko, again when
 * another kehikko is opened, when what is placed on it changes, and when its settings change on this page. Null
 * with no agent on it, or before the first answer; a read that fails says nothing.
 */
export function useOpenPrimary(open: Canvas | null): string | null {
  const [line, setLine] = useState<string | null>(null)
  const [heard, setHeard] = useState(0)
  const id = open?.id ?? null
  const placed = open ? open.placements.map((one) => one.i).join('\n') : ''
  useEffect(() => onKehikkoSettingsChanged((changed) => (changed === id ? setHeard((was) => was + 1) : undefined)), [id])
  useEffect(() => {
    setLine(null)
    if (id === null) return
    const stop = new AbortController()
    fetchKehikkoSettings(id, stop.signal).then(
      (answer) => setLine(primaryLine(answer)),
      () => undefined,
    )
    return () => stop.abort()
  }, [id, placed, heard])
  return line
}

/**
 * This space's kehikko, in the app's footer (`KehikkoReel.tsx`, between its neighbours): one space has one kehikko (`shared/spaceKehikot.ts`), and
 * this menu names it and swaps it — "use another kehikko here" lists the
 * project's other kehikot, and picking one makes it this space's. It is not a
 * list of several kehikot a space has: each space uses one at a time.
 *
 * The owner's words: "The kehikko-menu I'd also want to use the same menu as
 * the other two, all from how a kehikko is renamed etc." It used to be four
 * controls of its own — a name field, a chevron, a `+` and a bin. Now it is
 * the row grammar in `Menu.tsx`: removed by the X in two presses, made by "new
 * kehikko" at the end. The remove is flat rather than gone when this is the
 * only kehikko, because the server refuses that. The open one is a row of the
 * list like the others, marked by its eye (`MenuRow`) and no choice, with the
 * same gear and X, and F2 anywhere but on another row is its settings.
 *
 * Each row's gear (or F2 on the row) opens THAT kehikko's settings — its name,
 * its skills, its primary agent (`KehikkoSettings.tsx`). The person's words:
 * "Accessing a kehikko's settings should be from the kehikko dropdown, for each
 * one separately." The gear took the pencil's place; renaming is in General.
 */
export function Canvases({
  canvases,
  open,
  onOpen,
  onSettings = (id) => openKehikkoSettings('general', undefined, id),
  onCreate,
  onDelete,
  onMenu,
  describedBy,
}: {
  canvases: readonly Canvas[]
  open: Canvas | null
  onOpen(id: number): void
  /** Open one kehikko's settings; Kehikko settings by default. */
  onSettings?(id: number): void
  onCreate(): void
  onDelete(id: number): void
  /** Told when the menu opens or closes (the footer's reel takes the menu's order again on opening). */
  onMenu?(shown: boolean): void
  /** The id of what says which kehikko this is ("Current kehikko: …", `KehikkoReel.tsx`). */
  describedBy?: string
}) {
  /** Whether the menu is open: closed before a kehikko's settings open over it. */
  const [shown, setShownState] = useState(false)
  const setShown = (now: boolean) => {
    setShownState(now)
    onMenu?.(now)
  }
  /** Which kehikko's removal has been asked about but not yet confirmed. */
  const [arming, setArming] = useState<number | null>(null)
  const alone = canvases.length < 2
  /* Which agent this kehikko's starts and news go to: its own choice, said on it (each kehikko has its own). */
  const primary = useOpenPrimary(open)
  const { listed } = useKehikkoOrder(canvases)
  const others = listed.filter((one) => one.id !== open?.id)
  const removal = (canvas: Canvas): Parameters<typeof Remove>[0] => ({
    armed: arming === canvas.id,
    label: `remove ${canvas.name}`,
    question: 'remove it?',
    disabled: alone,
    why: alone ? 'the only kehikko cannot be removed' : 'remove — the modules on it keep running',
    onArm: () => setArming(canvas.id),
    onConfirm: () => {
      setArming(null)
      onDelete(canvas.id)
    },
  })
  /* How much is on it: how a person tells two kehikot apart when they gave
     both the same forgettable name. */
  const size = (canvas: Canvas) => <span className="text-muted-foreground shrink-0 text-[11px] tabular-nums">{canvas.placements.length}</span>
  const settings = (id: number) => {
    setShown(false)
    /* After the menu has closed and given focus back, so the window takes it. */
    setTimeout(() => onSettings(id), 0)
  }

  /* The button's `shrink` is 1, not a fraction: alone in the reel's track at 280 and 200 pixels, a flex factor under 1
     gives back only that fraction of the overflow, and the name ran off the window. The neighbours give way first. */
  return (
    <DropdownMenu open={shown} onOpenChange={setShown}>
      <Hint label={primary ? `this space’s kehikko — change it here · ${primary}` : 'this space’s kehikko — change it here'} side="top">
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label="switch kehikko"
            aria-describedby={describedBy}
            data-tour="kehikko"
            className="text-foreground h-6 max-w-52 min-w-6 shrink gap-1 px-1.5 text-xs font-medium max-[400px]:min-w-5 max-[640px]:has-[>svg]:px-1"
          >
            <LayoutGrid className="text-muted-foreground size-3 shrink-0 max-[300px]:hidden" />
            <span className="min-w-0 truncate" data-kehikko-current-name="">{open?.name ?? 'no kehikko'}</span>
            <ChevronUp className="text-muted-foreground size-3 shrink-0 max-[300px]:hidden" />
          </Button>
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent
        side="top"
        align="center"
        className="max-h-[60vh] w-64 max-w-(--radix-dropdown-menu-content-available-width) overflow-auto"
        onCloseAutoFocus={() => {
          setArming(null)
        }}
        /* F2 with no other kehikko's row under the keyboard is the open one's. */
        onKeyDown={(event) => {
          if (open && !event.defaultPrevented) renameKey(() => settings(open.id))(event)
        }}
      >
        {listed.length > 1 ? <SortSwitch picker="kehikot" label="kehikot" /> : null}
        {/* Every kehikko of the project, the one this space uses in its place with its eye (`MenuRow`), no choice. */}
        {listed.map((canvas) => {
          const remove = removal(canvas)
          return (
            <MenuRow
              key={canvas.id}
              kind="menu"
              current={canvas.id === open?.id}
              name={canvas.name}
              said={canvas.name}
              marks={size(canvas)}
              actions={
                <>
                  <RowButton label={`settings for ${canvas.name}`} about="kehikko settings" shortcut="F2" icon={Settings} onPress={() => settings(canvas.id)} data-kehikko-settings-row={canvas.id} />
                  <Remove {...remove} />
                </>
              }
              /* The open one's gear is always shown, not only under the pointer: a person told to choose a primary
                 agent in Kehikko settings must find it (#632). It is the one way there; no separate menu item. */
              pinned={remove.armed || canvas.id === open?.id}
              onPick={armedSelect(remove.armed, () => setArming(null), () => onOpen(canvas.id))}
              attrs={{
                onKeyDown: (event) => {
                  renameKey(() => settings(canvas.id))(event)
                  removeKey(remove)(event)
                },
              }}
            />
          )
        })}
        {/* The open kehikko's own primary agent, and the way to change it: its settings, at Agents. */}
        {open && primary ? (
          <DropdownMenuItem
            onSelect={() => {
              setShown(false)
              setTimeout(() => openKehikkoSettings('agents', undefined, open.id), 0)
            }}
            data-kehikko-primary=""
          >
            <Bot className="text-muted-foreground size-3 shrink-0" />
            <span className="min-w-0 truncate">{primary} on {open.name}</span>
          </DropdownMenuItem>
        ) : null}
        {open && others.length === 0 ? <NoOthers>No other kehikko to use here.</NoOthers> : null}
        <AddItem onAdd={onCreate} tour="new-kehikko">
          new kehikko…
        </AddItem>
        {/* A version of the open one to change while it stays as it was (`DuplicateKehikko.tsx`). */}
        <DropdownMenuItem onSelect={() => duplicateKehikko()} disabled={!open} data-duplicate-kehikko-item="">
          <Copy className="text-muted-foreground size-3 shrink-0" />
          duplicate this kehikko…
        </DropdownMenuItem>
        {/* The open one as a suggested layout — the project's, to travel
            with it, or the person's own. See `Layouts.tsx`. */}
        <DropdownMenuItem onSelect={() => openSaveLayout()} disabled={!open || open.placements.length === 0} data-save-layout-item="">
          <LayoutTemplate className="text-muted-foreground size-3 shrink-0" />
          save this kehikko as a layout…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
