import { spaceKeyOf } from '../shared/spaceKehikot.ts'
import { memo, useMemo, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import type { ComponentProps } from 'react'
import type { Layout } from 'react-grid-layout'
import Responsive from 'react-grid-layout/build/ResponsiveReactGridLayout'
import { Absent } from '@/canvas/Arriving.tsx'
import { Container } from '@/canvas/Container.tsx'
import { cornerHandle } from '@/canvas/CornerHandle.tsx'
import type { PressNote } from '@/canvas/HeaderMenus.tsx'
import { findControls, type Finds } from '@/canvas/useFinds.ts'
import type { useInbox } from '@/canvas/useInbox.ts'
import type { useRestarts } from '@/canvas/useRestarts.ts'
import { collapseFor } from '@/shared/appearance.ts'
import type { useAppearance } from '@/host/appearanceStore.ts'
import type { rememberedModules } from '@/host/arriving.ts'
import { COLUMNS, type Placement } from '@/shared/canvases.ts'
import type { Expanded as ExpandedOne } from '@/host/expand.ts'
import { chosen } from '@/shared/filters.ts'
import { CANVAS_ROWS } from '@/shared/fit.ts'
import { signedBy } from '@/host/folds.ts'
import type { FooterStore } from '@/host/footerStore.ts'
import { NO_HEADER, type Headers } from '@/shared/header.ts'
import { offersInboxUse } from '@/host/inboxUse.ts'
import { offersMessagesUse } from '@/host/messagesUse.ts'
import type { Presses } from '@/host/presses.ts'
import type { useRects } from '@/host/rects.ts'
import type { PinView, Presence, RegistryView } from '@/host/registry.ts'
import { PINNED_VERSION } from '@/host/restartModule.ts'
import type { Reveals } from '@/host/reveal.ts'
import { coveredForScope, scopeOfContainer } from '@/shared/scope.ts'
import { showing } from '@/host/standing.ts'
import type { subjectOf } from '@/shared/subject.ts'
import { pinnedPresence } from '@/host/versions.ts'
import { openWhatsNew } from '@/host/whatsNewClient.ts'
import { heldSpaceOf } from '@/shared/spaces.ts'
import type { PrimaryParts } from '@/canvas/frameParts.ts'
import { placedStanding } from './useKehikkoAgent.ts'
import { makePrimary, usePrimaryAnswer } from '@/host/primaryStore.ts'
import { postKehikkoSettings } from '@/host/kehikkoSettingsClient.ts'
import { primaryOffer, agentRoleFor, type KehikkoSettingsAnswer } from '@/shared/kehikkoSettings.ts'
import type { Live } from './live.ts'
import type { ReloadMarks } from './frameOrder.ts'
import type { useAgentMarks } from './useAgentMarks.ts'
import type { useDialogs } from './useDialogs.ts'
import type { useDragResize } from './useDragResize.ts'

/**
 * The grid, told its width rather than left to measure it.
 *
 * It used to be `WidthProvider(Responsive)`. `WidthProvider` renders once at a
 * hardcoded 1280 pixels, measures the element it rendered into, and renders
 * again at the real width — and the grid was then keyed by kehikko, so that happened
 * on EVERY switch, not once a load: every container drawn in the wrong column,
 * then moved. Its own answer, `measureBeforeMount`, was a trap of a different
 * kind: with it on, the measurement never arrived and the grid stayed at 1280
 * for the life of the page.
 *
 * The canvas already measures its own surface (`useRects`, for `room`), so the
 * width comes from there, and the grid is not drawn until there is one. A new
 * grid is born at its real width. See `host/switching.ts` for what that and the
 * rest of the switch cost before.
 *
 * It is imported from its own file: the package's index also loads
 * `WidthProvider` and, with it, a `ResizeObserver` polyfill, which the page
 * would ship and never use.
 */
const Grid = Responsive

/*
 * Grid geometry. The gaps, and only the gaps.
 *
 * There is no `ROW_HEIGHT` here any more. A row is not a size this file
 * chooses; it is `room / CANVAS_ROWS`, decided in `fit.ts` for the same reason
 * a column is `room / COLUMNS` — see the essay there, and the two wrong answers it
 * records. What is left in this constant is the air: eight pixels between
 * columns, and between rows at full size. Between rows it gives way on a short
 * window, down to a pixel, so fifty-six rows always fit (`rowGapFor` in
 * `fit.ts`): the grid is told the row gap the page worked out (`rowGap`).
 */
export const MARGIN: [number, number] = [8, 8]

type ContainerProps = ComponentProps<typeof Container>
/** A container's handler, as the page holds it: the same, with the module it is for first. */
type ForModule<K extends keyof ContainerProps> = NonNullable<ContainerProps[K]> extends (...args: infer A) => infer R ? (id: string, ...args: A) => R : never

/**
 * Everything the page hands each container on the grid: what is known about
 * its module, the open kehikko, and the page's handlers. Gathered in `App.tsx`
 * and read here exactly as the loop read them there.
 */
export interface CanvasWiring {
  /** What is drawn beneath a module's page (protocol 2.126.0: the conversation for its open draft); absent or null for none. */
  beneath?(module: string): ReactNode | null
  byId: ReadonlyMap<string, Presence>
  registry: RegistryView | null
  lastModules: ReturnType<typeof rememberedModules>
  pinViews: ReadonlyMap<string, PinView>
  live: Readonly<Record<string, Live>>
  staleOf: (id: string, found: Live | undefined) => boolean
  drawing: ReadonlySet<string>
  loadingCovers: ReadonlyMap<string, string | null>
  askedFor: number | null
  restarts: ReturnType<typeof useRestarts>
  setGenerations: Dispatch<SetStateAction<Record<string, number>>>
  /** Not read here: a change of it draws the containers again, for `staleOf`, which reads what the page found after its last draw. */
  generations: Readonly<Record<string, number>>
  /** A sweep; `true` asks every manifest again. */
  look: (fresh: boolean) => unknown
  open: { id: number; name: string; project?: number | null } | null
  openId: number | null
  about: ReturnType<typeof subjectOf>
  drawn: ReturnType<typeof useAppearance>
  signed: ReturnType<typeof useAgentMarks>['signed']
  arrangeMark: ReturnType<typeof useAgentMarks>['arrangeMark']
  body: ReturnType<typeof useRects>['body']
  headers: Headers
  footerStore: FooterStore
  reveals: Reveals
  presses: Presses
  pressNotes: Readonly<Record<string, PressNote>>
  /** The containers an agent reloaded, and taking a mark away. */
  reloadMarks: ReloadMarks
  clearReloadMark: (id: string) => void
  inbox: ReturnType<typeof useInbox>
  openWaitingQuestion(module: string): (() => void) | undefined
  messagesMuted: ReadonlySet<string>
  muteMessages: (module: string, muted: boolean) => void
  expandedNow: { module: { id: string } } | null
  setExpanded: (next: ExpandedOne | null) => void
  finds: Finds
  dialogs: Pick<ReturnType<typeof useDialogs>, 'openPrompts' | 'openTools' | 'openSkills' | 'openHelp' | 'openIntro' | 'openSettings'>
  onUnplace: (id: string) => void
  onGrow: ForModule<'onGrow'>
  onPin: ForModule<'onPin'>
  onCollapse: ForModule<'onCollapse'>
  onTile: ForModule<'onTile'>
  /** A press of a header item; `byPerson`: the person's own click, so a run carries its pass (protocol 2.170.0). */
  onPressItem: (id: string, press: Parameters<ForModule<'onPress'>>[1], byPerson?: boolean) => ReturnType<ForModule<'onPress'>>
  onFooterPressItem: ForModule<'onFooterPress'>
  onChooseFilter: ForModule<'onChoose'>
  onEverything: ForModule<'onEverything'>
  onRefreshEvery: ForModule<'onRefreshEvery'>
  onSelect: ForModule<'onSelect'>
}

/**
 * The grid of containers on the open kehikko: `react-grid-layout`, told its
 * width, its rows and its gestures (`useDragResize`), and one container per
 * placement. Moved out of `App.tsx` as it was drawn there; the layer it sits
 * in, and the pages beneath it, stay in `App.tsx`.
 */
export function CanvasGrid({ width, moving, gliding, laid, rowHeight, rowGap, onLayoutChange, gestures, containers, wiring }: {
  width: number
  moving: string | null
  gliding: number
  laid: Layout[]
  rowHeight: number
  /** The gap between rows, above the first and below the last: `rowGapFor` the room (`fit.ts`). */
  rowGap: number
  onLayoutChange: (next: Layout[]) => void
  gestures: ReturnType<typeof useDragResize>['gestures']
  containers: readonly Placement[]
  wiring: CanvasWiring
}): ReactNode {
  const margin = useMemo<[number, number]>(() => [MARGIN[0], rowGap], [rowGap])
  /* The open kehikko's agents and primary: the one reading the kehikko menu shows too (`host/primaryStore.ts`), read
     again when what is placed here changes, and changed at once by a press that makes another agent primary. */
  const placed = useMemo(() => containers.map((one) => one.i).join('\n'), [containers])
  const primary = usePrimaryAnswer(wiring.open?.id ?? null, placedStanding(placed, wiring.registry?.presences))
  return (
    <Grid
      style={{ position: 'relative' }}
      /*
       * ONE grid for every kehikko, never keyed by it. Keyed by the kehikko, every switch — of kehikko or
       * of space — was a new grid: every container's header, menus and body unmounted and mounted again
       * under the still copy, the modules on both kehikot as much as the rest (the person: "it looks like
       * it re-renders the whole space when many modules are the same and only move").
       *
       * Now a switch is a diff. The grid is handed the arriving kehikko's arrangement, and its children
       * are keyed by module (below), so a module on both keeps its container and is moved to its place;
       * only a container new on the kehikko arriving mounts, and only one not on it unmounts
       * (`dev/space-switch.drive.mjs`, `test/canvas-grid-keys.test.tsx`). It moves while it cannot be seen:
       * the incoming layer is held invisible while the switch prepares, the grid animates nothing it is
       * not told to (`in-motion`), and what the person sees move is the glide (`host/glide.ts`).
       */
      /* Told, not measured: see `Grid` above. */
      width={width}
      /* Animated only for a person's own drag or resize, and a fold. */
      className={moving !== null || gliding ? 'min-h-full in-motion' : 'min-h-full'}
      layouts={{ lg: laid }}
      breakpoints={{ lg: 0 }}
      cols={{ lg: COLUMNS }}
      rowHeight={rowHeight}
      /*
       * The canvas has a bottom, the way it has always had a right-hand
       * edge, and this is the line that gives it one.
       *
       * `cols` and `maxRows` are the same kind of statement: the axis has a
       * fixed number of divisions and nothing may exceed them. That is what
       * makes a column's width `room / 24` regardless of the content, and
       * with this it is what makes a row's height `room / 56` regardless of
       * the content — which is the whole of the fix in `fit.ts`.
       *
       * Verified in the library rather than assumed: `maxRows` reaches
       * `calcXY` and `calcWH` in `calculateUtils.js`, which clamp a DRAG to
       * `maxRows - h` and a RESIZE to `maxRows - y`. So a person feels the
       * bottom of the canvas while dragging, rather than discovering
       * afterwards that something was clipped.
       *
       * What it does NOT reach is the compaction that runs when the host
       * writes a placement itself, which is why `roomBelow` exists and why
       * `onHeight` calls it. A module asking to grow is the host writing a
       * placement, and this prop would not have stopped it.
       */
      maxRows={CANVAS_ROWS}
      margin={margin}
      containerPadding={margin}
      draggableHandle=".container-grip"
      onLayoutChange={onLayoutChange}
      /* A drag by the grip and a pull on a corner, measured as they move: `gestures`, see
         `app/useDragResize.ts`. */
      {...gestures}
      /* A container cannot be dropped into another container's space; the grid pushes
         instead. Free placement would let one module hide another, and a
         module a person cannot find is worse than one they have to arrange
         around. */
      compactType="vertical"
      resizeHandles={['se', 'sw', 'ne', 'nw']}
      resizeHandle={cornerHandle}
    >
      {containers.map((placement) => (
        /* The grid's own child, keyed by the module it holds (one container per module on a kehikko): what it
           positions, and what a switch keeps when the module is on both kehikot. */
        <div key={placement.i}>
          <CanvasContainer placement={placement} wiring={wiring} primary={primary} />
        </div>
      ))}
    </Grid>
  )
}

/**
 * Drawn again only when its placement or something it reads from the wiring changed.
 *
 * The page above is drawn again for many things a container shows none of — the tree of spaces on the host's news,
 * a switch's phases, the strip's menus — and every one of them drew every container and its header and menus
 * again (`dev/perf/renders.mjs`: most of what a space switch or the host's news drew). What a container draws is
 * its placement and the wiring's parts, read in the render alone, so the same placement and the same parts draw the
 * same container. The wiring is a new object every time; its parts are compared one by one, the dialogs' openers
 * too. A part made anew on every render of the page draws the containers as before, never fewer than needed.
 */
const CanvasContainer = memo(CanvasContainerNow, (was, now) => {
  if (was.placement !== now.placement) return false
  if (was.primary !== now.primary) return false
  for (const key of Object.keys(now.wiring) as (keyof CanvasWiring)[]) {
    if (key === 'dialogs') continue
    if (was.wiring[key] !== now.wiring[key]) return false
  }
  if (Object.keys(was.wiring).length !== Object.keys(now.wiring).length) return false
  const a = was.wiring.dialogs
  const b = now.wiring.dialogs
  return (Object.keys(b) as (keyof CanvasWiring['dialogs'])[]).every((key) => a[key] === b[key])
})

/**
 * What an agent module's container offers about the kehikko's primary agent (`PrimaryCrown.tsx`): the crown on the
 * primary, "Make primary agent" on the others. Undefined for a module that is not an agent on this kehikko. A press
 * writes through the one writer of the setting (`POST /host/kehikko-settings`, the page's own); the answer moves the
 * crown on every container at once.
 */
function primaryPartsOf(module: string, kehikko: number | null, answer: KehikkoSettingsAnswer | null, space: string): PrimaryParts | undefined {
  const offer = kehikko === null ? null : primaryOffer(module, answer)
  if (!offer || !answer || kehikko === null) return undefined
  const agents = answer.agents.map((one) => one.id)
  const role = agentRoleFor(module, answer)
  const secondary = role === 'secondary'
  return {
    ...offer,
    secondary,
    tertiary: role === 'tertiary',
    onSecondary: role !== 'tertiary' && !offer.crowned && answer.primary && agents.includes(answer.primary) ? () => {
      postKehikkoSettings(kehikko, { secondary: secondary ? null : module }, space).catch((error: unknown) => console.warn('[kehikot] the secondary agent was not changed:', error))
    } : undefined,
    onMake: (id) => {
      makePrimary(kehikko, id ?? module, space).catch((error: unknown) => console.warn('[kehikot] the primary agent was not changed:', error))
    },
  }
}

/** One placement: its module's container, or what stands in for a module this computer does not have. */
function CanvasContainerNow({ placement, wiring, primary }: { placement: Placement; wiring: CanvasWiring; primary: KehikkoSettingsAnswer | null }) {
  const {
    byId, registry, lastModules, pinViews, live, staleOf, drawing, loadingCovers, askedFor, restarts, setGenerations, look,
    open, openId, about, drawn, signed, arrangeMark, body, headers, footerStore, reveals, presses, pressNotes, reloadMarks, clearReloadMark,
    inbox, openWaitingQuestion, messagesMuted, muteMessages, expandedNow, setExpanded, finds, onUnplace, onGrow, onPin, onCollapse, onTile,
    onPressItem, onFooterPressItem, onChooseFilter, onEverything, onRefreshEvery, onSelect,
  } = wiring
  const { openPrompts, openTools, openSkills, openHelp, openIntro, openSettings: openModuleSettings } = wiring.dialogs
  /* A pinned container shows its version's presence, or the pin's
     sentence while the version is on its way — never the latest
     copy's page. See `pinnedPresence`. */
  const { presence, waiting } = pinnedPresence(
    byId.get(placement.i),
    placement.version ?? null,
    open ? pinViews.get(`${open.id}|${placement.i}`) : undefined,
  )
  if (!presence) {
    /* Missing only once a reading of the whole registry says so; until then, on its way. */
    return <Absent id={placement.i} reading={registry} name={lastModules.get(placement.i)?.name ?? null} onRemove={() => onUnplace(placement.i)} />
  }
  const found = waiting ? undefined : live[presence.id]
  return (
    <Container
      presence={presence}
      beneath={wiring.beneath?.(presence.id) ?? undefined}
      /* The page, the cover, or a notice. Nothing found yet is a
         module that has been framed and has not spoken, which
         `condition` alone cannot express: discovery said `ready`
         because the manifest read, not because the page answered. */
      showing={showing(presence, found && { ...found, stale: staleOf(presence.id, found), held: drawing.has(presence.id), label: loadingCovers.get(presence.id) ?? null }, askedFor === openId, restarts.of(presence.id))}
      loading={!drawing.has(presence.id) && loadingCovers.has(presence.id) ? { label: loadingCovers.get(presence.id) ?? null } : null}
      restart={restarts.of(presence.id)}
      /* A kept module that answers is restarted by Restart anyway's two presses; one that does not is simply started. */
      onRestart={() => restarts.restart(presence.id, { kept: presence.keep === true && presence.reached === true })}
      /* A pinned version's process is the version's, not the module's own copy a restart names. */
      restartBlocked={placement.version ? PINNED_VERSION : undefined}
      /* "Reload page", in the Container menu and on a page that went silent or failed: a new document, as a restart gives. */
      onReload={() => {
        clearReloadMark(presence.id)
        setGenerations((was) => ({ ...was, [presence.id]: (was[presence.id] ?? 0) + 1 }))
      }}
      reloaded={placement.version ? null : (reloadMarks[presence.id] ?? null)}
      onReloadSeen={() => clearReloadMark(presence.id)}
      coverDetail={waiting ? presence.line : undefined}
      fault={found?.fault ?? null}
      body={body(presence.id)}
      grow={placement.grow}
      onGrow={(grow) => onGrow(presence.id, grow)}
      pinned={placement.pinned}
      onPin={(pinned) => onPin(presence.id, pinned)}
      collapsed={placement.collapsed}
      onCollapse={(collapsed) => onCollapse(presence.id, collapsed)}
      tiled={placement.tiled === true}
      onTile={(tiled) => onTile(presence.id, tiled)}
      /* What the collapse button does: Settings › Appearance's, the same for every container. */
      collapseMakes={collapseFor(drawn, presence.id)}
      /* How far a fold goes, and when the rows show: Settings › Appearance's, the same for every container. */
      foldRows={drawn.foldRows}
      rowsMode={drawn.rows}
      foldedBy={signedBy(signed && signed.kehikko === openId ? signed.marks : null, placement)}
      arrangedBy={arrangeMark && arrangeMark.kehikko === openId && arrangeMark.changed.includes(placement.i) ? arrangeMark.by : null}
      header={headers[presence.id] ?? NO_HEADER}
      /* A press on whichever frame is standing, judged against
         what is declared now — see `onPressItem`. */
      onPress={(press) => onPressItem(presence.id, press, true)}
      /* Its declared footer (protocol 2.38.0), pressed the same way with `place: 'footer'`. */
      footerSource={footerStore.source(presence.id)}
      onFooterPress={(press) => onFooterPressItem(presence.id, press)}
      /* Which rows are revealed: on hover or on click, as `rowsMode` says. Every container
         has a say now, so the reveal is handed to all of them. */
      reveals={reveals}
      /* And the keyboard to that frame after a press that closed
         its menu — see `focusAfter` in `shared/header.ts`. */
      onKeyboard={() => presses.focus(presence.id)}
      /* Full screen for a run that asks for it, on THIS frame; an
         agent's `press_item` never comes this way. */
      surface={{
        enter: () => presses.fullscreen(presence.id),
        leave: () => presses.leaveFullscreen(presence.id),
      }}
      pressNote={pressNotes[presence.id] ?? null}
      /* The offer is the conversation's — it dies with the program —
         and the choice is the arrangement's. See `Live` above. */
      filters={found?.filters ?? []}
      chosen={chosen(found?.filters ?? [], placement.filters)}
      onChoose={(group, option) => onChooseFilter(presence.id, group, option)}
      onEverything={() => onEverything(presence.id)}
      /* `?? null` folds "never said anything" and "said there is
         nothing to clear" into the one thing the header draws for
         both, which is nothing. `Live.clear` keeps them apart for
         whoever is working out why a control is missing. */
      clear={found?.clear ?? null}
      /* The press, made at the moment of the press, on whichever
         frame is standing — see `presses.ts`. Nothing is stored and
         nothing is replayed: a press at a module that has gone does
         nothing at all, which is the only correct answer. */
      onClear={() => presses.press(presence.id)}
      /* Straight through, and never reconciled against anything the
         host knows: `at` is the module's statement about its own
         data. See `Refreshing.tsx`. */
      refresh={found?.refresh}
      /* And the setting beside it, which is the host's. The pair is
         the whole shape of this feature — the module owns the
         state, the container owns the clock. */
      refreshEvery={placement.refreshEvery}
      /* A press, like the clear, on whichever frame is standing.
         The interval in the effect above calls the same thing. */
      onRefresh={() => presses.refresh(presence.id)}
      onRefreshEvery={(every) => onRefreshEvery(presence.id, every)}
      selected={placement.selected}
      onSelect={(selected) => onSelect(presence.id, selected)}
      onPrompts={() => openPrompts(presence.id)}
      onTools={() => openTools(presence.id)}
      onSkills={() => openSkills(presence.id)}
      onHelp={() => openHelp(presence.id)}
      onIntro={() => {
        openIntro(presence.id, { name: presence.name ?? presence.id, summary: presence.summary }, false)
      }}
      onNotes={() => openWhatsNew({ item: presence.id })}
      onSettings={() => {
        openModuleSettings(presence.id, null)
      }}
      scope={presence.module ? scopeOfContainer(presence.module, placement.scope) : null}
      onStarted={() => void look(true)}
      onRemove={() => onUnplace(presence.id)}
      kehikko={open?.name ?? null}
      space={heldSpaceOf(about)?.ids.join('/') || null}
      oneEpic={!waiting && coveredForScope(about.scope, presence.module, placement.pinned, placement.scope)}
      canvas={open?.id ?? null}
      primary={primaryPartsOf(presence.id, open?.id ?? null, primary, spaceKeyOf(wiring.about))}
      version={placement.version ?? null}
      current={waiting ? null : (presence.module?.version ?? null)}
      /* The server has written the pin and woken this page for the
         kehikko; looking again picks up what the version is doing. */
      onVersion={() => void look(true)}
      /* "Use inbox": the person's, per module and machine-wide; a row of the Container menu. */
      inboxUse={
        offersInboxUse(presence.module, inbox.muted.has(presence.id))
          ? { on: !inbox.muted.has(presence.id), onChange: (on) => inbox.use(presence.id, on) }
          : undefined
      }
      /* "Messages to agents": the person's, per module in this project; the row after "Use inbox". */
      messagesUse={
        offersMessagesUse(presence.module, messagesMuted.has(presence.id))
          ? { on: !messagesMuted.has(presence.id), onChange: (on) => muteMessages(presence.id, !on) }
          : undefined
      }
      /* "Move to space…" (#817): one of its sessions open in this project's Inbox filed under another space. */
      moveSessions={open?.project != null && inbox.open.some((one) => one.module === presence.id && one.session) ? { project: open.project } : undefined}
      /* "Expand": shown large over the canvas for a while, and put back (`host/expand.ts`). */
      expand={
        open
          ? {
              on: expandedNow?.module.id === presence.id,
              onChange: (on) => setExpanded(on ? { kehikko: open.id, id: presence.id } : null),
            }
          : undefined
      }
      onWaitingQuestion={openWaitingQuestion(presence.id)}
      onActivitySeen={() =>
        inbox.see(inbox.open.filter((one) => one.module === presence.id && one.state === 'done'))
      }
      find={findControls(finds, presence.id)}
    />
  )
}
