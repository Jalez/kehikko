import type { ReactNode } from 'react'
import type { ActivityState, FilterGroup, FooterItem, HeaderItem } from 'kehikot-module-protocol'

import type { Collapse } from '@/shared/appearance.ts'
import type { Choice } from '@/shared/filters.ts'
import type { ReloadMark } from '@/shared/frameReload.ts'
import type { FindBar as FindBarState } from '@/host/find.ts'
import type { FooterSource } from '@/host/footerStore.ts'
import type { Pressed, Pressing } from '@/shared/header.ts'
import type { Presence } from '@/host/registry.ts'
import type { RestartState } from '@/host/restartModule.ts'
import type { Reveals } from '@/host/reveal.ts'
import type { FoldRows, ShowRows } from '@/shared/rows.ts'
import type { ContainerScope } from '@/shared/scope.ts'
import type { Showing } from '@/host/standing.ts'
import type { PressNote, Surface } from './HeaderMenus.tsx'

/** What a container is handed: the module, what it shows, and every press it can make. */
export interface ContainerProps {
  /**
   * Drawn beneath the module's page, inside the container (protocol 2.126.0): the conversation that only reads for
   * the module's open draft (`DraftConversation.tsx`). The page's body shrinks to make room, and is measured as ever.
   * Absent: nothing beneath.
   */
  beneath?: ReactNode
  /**
   * The find bar over this container's page (protocol 2.69.0, `host/find.ts`): its state and what
   * its controls do. Absent or closed: no bar.
   */
  find?: FindControls | null
  presence: Presence
  /**
   * The project is on "All epics" and this module works on one epic at a
   * time: the body says so over the page, which is kept hidden underneath.
   * Decided by `coveredForScope` in `shared/scope.ts`, for this body and the
   * frames layer alike.
   */
  oneEpic?: boolean
  /**
   * What this container shows — the page, the cover, or a notice — decided
   * once, in `host/standing.ts`, for this body and the frames layer alike.
   */
  showing: Showing
  /**
   * The page is redrawing for a new context and was not drawn in time
   * (protocol 2.84.0, `kehikot.loading`): the cover over it, in the module's
   * words or `null` for the host's. Drawn over the page's place while it is
   * still the page, so its header and footer stay as they are.
   */
  loading?: { label: string | null } | null
  /** A second line for the cover, when something more specific is known (a pinned version being prepared). */
  coverDetail?: string
  fault: string | null
  /** Where the module's page goes. Handed to the canvas so it can be measured. */
  body: (element: HTMLElement | null) => void
  /** Whether this container follows the height its module asks for. */
  grow: boolean
  onGrow(grow: boolean): void
  /** Whether this container is pinned, and stops hearing about the canvas. */
  pinned: boolean
  onPin(pinned: boolean): void
  /**
   * Whether this container is folded down to its header.
   *
   * The module keeps running and its page keeps its document; it is simply not
   * drawn. See the essay on `onCollapse` in `App.tsx`, and `Frames.tsx` for why
   * hiding a page and destroying one are nowhere near the same thing.
   */
  collapsed: boolean
  onCollapse(collapsed: boolean): void
  /**
   * Whether this container is drawn as a tile (`shared/columns.ts`, `canvas/Tile.tsx`): its header,
   * then a small square — the module's own tile where it draws one (`host/tile.ts`), else the host's.
   * The module keeps running; the collapse button restores it.
   */
  tiled?: boolean
  onTile?(tiled: boolean): void
  /** What the collapse button does to an open container: Settings › Appearance's (`shared/appearance.ts`). */
  collapseMakes?: Collapse
  /**
   * How far a fold goes: the header (1), or the header and footer (2, drawn
   * only while the footer is). Settings › Appearance's, the same for every
   * container (`shared/appearance.ts`).
   */
  foldRows?: FoldRows
  /**
   * When the header and footer show: Settings › Appearance's, the same for
   * every container. Absent: on hover when `reveals` is given, else always.
   */
  rowsMode?: ShowRows
  /**
   * Who left this container folded or unfolded as it is, when it was not the
   * person — "an agent". The fold control is drawn filled and says so, and a
   * press on it puts the container back. See `host/folds.ts`.
   */
  foldedBy?: string | null
  /**
   * Who resized, moved or showed this container, when it was an agent's `arrange_modules` and
   * the kehikko is still as it left it. Drawn as a dashed outline that takes no room; the mark at
   * the foot of the kehikko names it and has Undo. See `shared/arrange.ts`.
   */
  arrangedBy?: string | null
  /**
   * What the module last declared for this container's menus
   * (`kehikot.header`): its view switches, toggles, jumps and runs, drawn as
   * View, Go and Run. Empty for a module that has declared nothing, which
   * draws no module menu at all. See `HeaderMenus.tsx` and `shared/header.ts`.
   */
  header?: readonly HeaderItem[]
  /**
   * One item of that header was chosen. Answers what became of it — taken,
   * or not and why — once the module has said. A press, made on whichever
   * frame is standing, like `onClear`.
   */
  onPress?(press: Pressing): Promise<Pressed>
  /**
   * What the module last declared for its footer (protocol 2.38.0). Empty
   * draws no row: a module that declared nothing has no footer at all.
   */
  footer?: readonly FooterItem[]
  /**
   * The same, read from where the page holds it (`FooterStore.source`), in place of `footer`: a
   * readout ticking then re-renders the footer row alone, and this container only when the module
   * starts or stops declaring a footer at all.
   */
  footerSource?: FooterSource
  /** Send one press on a footer item. See `footerPressing` in `shared/footer.ts`. */
  onFooterPress?(press: Pressing): Promise<Pressed>
  /**
   * Which containers have their header and footer revealed in focus mode
   * (`host/reveal.ts`). The container, its header and its footer are sources;
   * the module's frame, in the other layer, is the fourth.
   */
  reveals?: Reveals | null
  /**
   * Hand the keyboard to the module's page: called after a press that closed
   * the menu it was made in, instead of focus going back to the menu's
   * trigger. See `focusAfter` in `shared/header.ts`.
   */
  onKeyboard?(): void
  /** Full screen for a run that asks for it. See `HeaderMenus` and `host/surface.ts`. */
  surface?: Surface
  /** An agent pressed an item here through the host's door: said on the menu's trigger for a moment. */
  pressNote?: PressNote | null
  /**
   * What this module says it can be narrowed by, right now.
   *
   * Empty for almost every module, and empty is not a state that draws
   * anything: see `Filters.tsx`. A module that never sends an offer has exactly
   * the header it had before this existed.
   */
  filters: readonly FilterGroup[]
  /** Which option is current in each group, already reconciled against `filters`. */
  chosen: Choice
  onChoose(group: string, option: string | string[]): void
  onEverything(): void
  /**
   * What this module says it can clear of what it is showing, in its own words.
   *
   * `null` for almost every module — including every module that has never
   * mentioned the idea — and `null` draws nothing at all: see `Clearing.tsx`. A
   * paper cannot delete a paper, and a header full of controls that cannot work
   * is a header nobody reads.
   */
  clear: string | null
  /** Send the press. The host arms; this is called only by the second press. */
  onClear(): void
  /**
   * What this module says about being read again: whether it can be, when it
   * last was, and whether it is reading right now.
   *
   * `undefined` for almost every module — including every module that has never
   * mentioned the idea — and that draws nothing at all, like the other two
   * offers. The middle field is the module's own fact about its own data, which
   * is why this is a state a module REPORTS rather than something the host works
   * out from when it last asked; see `Refreshing.tsx`.
   */
  refresh: { can: boolean; at: string | null; busy: boolean } | undefined
  /** How often this container reads on its own, in minutes, or `null`. The host's setting. */
  refreshEvery: number | null
  onRefresh(): void
  onRefreshEvery(every: number | null): void
  /**
   * Whether this container has been picked out as a target on this kehikko.
   *
   * A fact about the canvas, not about the module. It does cross the wire now
   * — every module on the kehikko is told which containers are picked out, in
   * `context.containers` — and the program inside is not told anything
   * SPECIAL for being one of them: it reads the same list its neighbours read.
   * See the essay on `onSelect` in `App.tsx`.
   */
  selected: boolean
  onSelect(selected: boolean): void
  /** Open the host's prompt dialog for this container. */
  onPrompts(): void
  /** Open the host's tools window for this module. */
  onTools(): void
  /** Open the host's skills window for this module (protocol 2.5.0). Absent: no Skills row. */
  onSkills?(): void
  /**
   * Open the module's "How to use" (protocol 2.52.0) when its manifest says how (`helpFor`), else its
   * "About <name>" — the same row of its Help menu either way. Absent: no such row.
   */
  onHelp?(): void
  /**
   * Open the module's own introduction (protocol 2.57.0) in the app's introduction dialog. An
   * "Introduction…" row in its Help menu only when the module has one (`introFor`); absent: never.
   */
  onIntro?(): void
  /** Open What's new at this module's release notes: "What's new…" in its Help menu. Absent: no row. */
  onNotes?(): void
  /**
   * Open this module's settings (protocol 2.15.0): a gear in the row at 220 px and wider, folded or
   * not; under that, "Settings…" in the Container rows (in "⋯" when the module has menus). One entry at
   * every width (`layoutOf` in `host/headerOffer.ts`). See `ModuleSettings.tsx`.
   */
  onSettings?(): void
  /**
   * The container's scope (protocol 2.29.0): the "Scope:" row of the Container menu at every width,
   * which opens the settings window. Not drawn in the row: the menu says it, and the row's room goes
   * to what `ROW_PRIORITY` keeps. Absent or null while the module's manifest has not been read.
   */
  scope?: ContainerScope | null
  /** Look again, after this module has been started. */
  onStarted(): void
  /**
   * Restart this module (`/host/restart-module`): "Restart module" in the Container menu, which every
   * container has whatever the module declared (`host/restartModule.ts`). Disabled with the reason for
   * a module this host did not start. Left out, a press does nothing (a test that does not look).
   */
  onRestart?(): void
  /** What the page knows of a restart it asked for here. See `host/restartModule.ts`. */
  restart?: RestartState
  /** Why this container's module cannot be restarted from here though the host started it (a pinned version). */
  restartBlocked?: string
  /** "Reload page", in the Container menu and on a notice over a page that went silent or failed: a new document for the frame. */
  onReload?(): void
  /** An agent reloaded this container's page: who and why, until the person takes the mark away. */
  reloaded?: ReloadMark | null
  onReloadSeen?(): void
  onRemove(): void
  /** The open kehikko's name and the space the project is in (its ids joined by `/`; null for Root), written under any feedback filed from here. */
  kehikko: string | null
  space: string | null
  /** The open kehikko's id, which a version pin is stored on. */
  canvas?: number | null
  /** The tag this container is pinned to, or null for latest. See `Versions.tsx`. */
  version?: string | null
  /**
   * What the running copy calls itself. For a pinned container that is not
   * running yet, `presence` is a stand-in, so the latest checkout's version
   * would be the wrong thing to show; the caller says.
   */
  current?: string | null
  /** A pin or unpin went through. */
  onVersion?(): void
  /** The worst state this module's items hold (`shared/activity.ts`), or null. Drawn as one dot beside the condition dot. */
  activity?: ActivityState | null
  /** The finished dot was pressed: this module's finished items were seen. */
  onActivitySeen?(): void
  /** Open the waiting conversation offered at this place. */
  onWaitingQuestion?(): void
  /**
   * "Use inbox" for this module (`host/inboxUse.ts`): whether what it says reaches the Inbox, and the
   * person's change. A checkbox row of the Container menu at every width and fold. Absent: no row.
   */
  inboxUse?: { on: boolean; onChange(on: boolean): void }
  /**
   * "Messages to agents" for this module in this project (`host/messagesUse.ts`): whether its own
   * messages reach the agent sessions, and the person's change. A row of the Container menu. Absent: no row.
   */
  messagesUse?: { on: boolean; onChange(on: boolean): void }
  /**
   * "Move to space…" (#817): the project whose sessions of this module may be filed under another space, when the
   * module has any open in its Inbox. A row of the Container menu that opens `SessionMove`. Absent: no row.
   */
  moveSessions?: { project: number }
  /**
   * This module is an agent on the open kehikko: whether it is the kehikko's primary agent (the crown,
   * `PrimaryCrown.tsx`), and the "Make primary agent" row of the Container menu. Absent: not an agent here.
   */
  primary?: import('./frameParts.ts').PrimaryParts
  /**
   * "Expand" (`host/expand.ts`): whether this container is shown large over the canvas now, and the
   * person's change. A row of the Container menu while its page is showing and it is not folded.
   */
  expand?: { on: boolean; onChange(on: boolean): void }
}

/** The find bar of one container, as the canvas hands it over (`useFinds`). */
export interface FindControls {
  bar: FindBarState
  mac: boolean
  onQuery(query: string): void
  onCase(caseSensitive: boolean): void
  onStep(direction: 'next' | 'prev'): void
  onClose(): void
}
