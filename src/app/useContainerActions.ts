import type { ContainerActionsDeps } from './useRefresh.ts'
import { useCallback } from 'react'
import { type FilterGroup } from 'kehikot-module-protocol'
export type { ContainerActionsDeps } from './useRefresh.ts'

import { place, unplace } from '../shared/canvases.ts'
import { pressed, tiledTo } from '../shared/columns.ts'
import { sameChoice, settle as settleFilters } from '../shared/filters.ts'
import { useRefreshEvery, useRefreshClock } from './useRefresh.ts'

/**
 * What a person, or a module, does to one container on the open kehikko: place and remove it, pin,
 * fold, tile, select and grow it, its filters, its prompt, and its refresh — with the clock that
 * refreshes it. Called by `App.tsx` at the point these were written, so the page's hooks run in the
 * same order.
 */
export function useContainerActions(deps: ContainerActionsDeps) {
  return {
    ...usePlaceAndPin(deps),
    ...useAnnouncements(deps),
    ...useRefreshEvery(deps),
    ...useRefreshClock(deps),
    ...useFilterChoice(deps),
    ...useContainerEdits(deps),
  }
}

/** Place a container, remove it, pin it. */
function usePlaceAndPin({ open, change }: ContainerActionsDeps) {
  const onPlace = useCallback(
    (id: string) => change({ placements: place(open?.placements ?? [], id) }),
    [change, open?.placements],
  )

  const onUnplace = useCallback(
    (id: string) => change({ placements: unplace(open?.placements ?? [], id) }),
    [change, open?.placements],
  )

  /* A module saying how tall it would like to be — acted on only where asked, through the same
     rule a hand on the resize handle goes through: `onHeight`, from `useDragResize`. */
  /**
   * Pin a container, or let it go.
   *
   * A pinned container keeps whatever it was last told and hears nothing further
   * about this canvas — which is how two containers end up on two different epics,
   * side by side, to be compared.
   *
   * The module is TOLD, in `kehikot.context`. This host refused to pin at all
   * until the protocol had a word for it, because a silent pin leaves a module
   * describing itself as showing the open epic while it shows a remembered one,
   * with no way to tell a person's pin from the canvas not having moved. See
   * `pinned` in the protocol's `wire.ts`, and `ModuleFrame` for the one message
   * that still goes out after the freeze.
   */
  const onPin = useCallback(
    (id: string, pinned: boolean) => {
      const placements = (open?.placements ?? []).map((p) => (p.i === id ? { ...p, pinned } : p))
      change({ placements })
    },
    [change, open?.placements],
  )

  return { onPlace, onUnplace, onPin }
}

/** What a module announces about its container: its filter offer, whether it can be cleared, whether it can be read again. */
function useAnnouncements({ open, change, setLive }: ContainerActionsDeps) {
  /**
   * A module has said what it can be narrowed by.
   *
   * Two things happen, and they are deliberately not the same thing.
   *
   * The offer is remembered against the CONVERSATION, because it belongs to a
   * running program: it changes when the module's own words change (a count in
   * a label), and it should vanish when the module does.
   *
   * And the stored choice is pruned against it, which is the only moment this
   * host is in a position to do that. Anything the module is no longer offering
   * stops being carried — see `settle` in `shared/filters.ts` for why reconciling
   * on read alone would leave a dead value in the database forever, invisible,
   * ready to come back to life under the same spelling two versions later.
   *
   * Written only when it would actually change something. A module that
   * re-announces the same offer twenty times a minute — which is the ordinary
   * case, since a label with a count in it changes whenever the count does —
   * must not be twenty writes to the arrangement.
   */
  const onOffer = useCallback(
    (id: string, groups: FilterGroup[]) => {
      setLive((was) => ({
        ...was,
        [id]: {
          condition: was[id]?.condition ?? 'ready',
          line: was[id]?.line ?? null,
          build: was[id]?.build,
          fault: was[id]?.fault ?? null,
          filters: groups,
          clear: was[id]?.clear,
        },
      }))

      const placements = open?.placements ?? []
      const container = placements.find((p) => p.i === id)
      if (!container) return
      const kept = settleFilters(groups, container.filters, container.filters)
      if (sameChoice(kept, container.filters)) return
      change({ placements: placements.map((p) => (p.i === id ? { ...p, filters: kept } : p)) })
    },
    [change, open?.placements],
  )

  /**
   * A module has said that what it is showing can be cleared, or that it cannot.
   *
   * Half of what `onOffer` does, and the missing half is the interesting part.
   * A filter offer has to be reconciled against a stored CHOICE, because a
   * filter is true for as long as it is on and outlives the program that
   * offered it. A clear offer has nothing stored against it and never will: a
   * press is an event, and there is no state for a container to carry from one
   * day to the next saying that somebody once pressed it. So this writes to the
   * conversation and touches the arrangement not at all — no placement changes,
   * nothing reaches the database, and a module that re-announces forty times a
   * minute because its count is moving costs exactly forty re-renders and zero
   * writes.
   *
   * `null` is kept rather than turned into an absence, because the two are
   * different things worth telling apart when somebody is working out why a
   * control is missing. See `clear` on `Live`.
   */
  const onClearable = useCallback((id: string, label: string | null) => {
    setLive((was) => ({
      ...was,
      [id]: {
        condition: was[id]?.condition ?? 'ready',
        line: was[id]?.line ?? null,
        build: was[id]?.build,
        fault: was[id]?.fault ?? null,
        filters: was[id]?.filters,
        clear: label,
        refresh: was[id]?.refresh,
      },
    }))
  }, [])

  /**
   * A module has said whether it can be read again, and when it last was.
   *
   * Shaped like `onClearable` and not like `onOffer`, and the reason is the
   * same one: there is a stored setting beside this — the INTERVAL — but
   * nothing in this announcement reconciles against it. A filter offer has to
   * be settled against a stored choice, because an option that goes away leaves
   * a container narrowed by a value nobody can see. An interval cannot go stale
   * that way: "every five minutes" means the same thing whatever the module
   * ships next, and a module that stops being refreshable simply stops being
   * asked. So this writes to the conversation and touches the arrangement not
   * at all.
   *
   * Which matters here more than it did there, because of how often this
   * arrives. A module announces at least twice per refresh — `busy` on the way
   * in, a new `at` on the way out — and a container on a five-minute clock does
   * that all day. Every one of those being a write to the arrangement would be
   * a database row per tick per container, for a number nobody edited.
   */
  const onRefreshable = useCallback((id: string, state: { can: boolean; at: string | null; busy: boolean }) => {
    setLive((was) => ({
      ...was,
      [id]: {
        condition: was[id]?.condition ?? 'ready',
        line: was[id]?.line ?? null,
        build: was[id]?.build,
        fault: was[id]?.fault ?? null,
        filters: was[id]?.filters,
        clear: was[id]?.clear,
        refresh: state,
      },
    }))
  }, [])

  return { onOffer, onClearable, onRefreshable }
}

/** A choice in a module's filter groups, and everything back. */
function useFilterChoice({ open, change, live }: ContainerActionsDeps) {
  /**
   * Somebody chose a value in one of a module's filter groups.
   *
   * Stored as the press, and reconciled on the way back out. `settle` drops a
   * group that is on its module's own resting option rather than writing it
   * down, because a store that recorded "this one is at its default" could not
   * tell somebody who chose the default from somebody who never chose anything
   * — and only one of those should survive the module changing its mind about
   * what the default is.
   *
   * The host has no idea what was chosen and never finds out. It writes a
   * string it was handed under a key it was handed, and the module reads both
   * back out of the next `kehikot.context`.
   */
  const onChooseFilter = useCallback(
    (id: string, group: string, option: string | string[]) => {
      const placements = open?.placements ?? []
      const container = placements.find((p) => p.i === id)
      if (!container) return
      const offer = live[id]?.filters ?? []
      const kept = settleFilters(offer, { ...container.filters, [group]: option }, container.filters)
      change({ placements: placements.map((p) => (p.i === id ? { ...p, filters: kept } : p)) })
    },
    [change, live, open?.placements],
  )

  /** Everything back. One press, and the empty record is how "nothing chosen" is spelled. */
  const onEverything = useCallback(
    (id: string) => {
      const placements = open?.placements ?? []
      change({ placements: placements.map((p) => (p.i === id ? { ...p, filters: {} } : p)) })
    },
    [change, open?.placements],
  )

  return { onChooseFilter, onEverything }
}

/** A container's prompt, fold, tile, selection and growth. */
function useContainerEdits({ open, change }: ContainerActionsDeps) {
  /** Write what one container says, and who it says it to. */
  const onWritePrompt = useCallback(
    (id: string, prompt: string, aimedAt: string | null) => {
      const placements = (open?.placements ?? []).map((p) =>
        p.i === id ? { ...p, prompt, promptFor: aimedAt } : p,
      )
      change({ placements })
    },
    [change, open?.placements],
  )

  /**
   * Fold a container down to its header, or unfold it.
   *
   * ## Folding is a state, not a height
   *
   * This sets `collapsed` and nothing else, and asks `redrawn` what every
   * container is drawn at now. The container's `wish` — the height its owner
   * asked for — is left exactly as it was, which is what unfolding returns it
   * towards: not a height remembered at the moment of folding and put back,
   * but the same wish every other gesture is drawn from, granted by the same
   * rule. See `granted` in `shared/columns.ts` for why there is no remembered
   * height: there used to be one, `openH`, and it was thrown away on unfold
   * exactly when a squeezed container needed it.
   *
   * What follows for the neighbours is the point. Folding hands rows to the
   * column, and a column-mate that had been squeezed to make room for this
   * container is drawn back at ITS wish — not because anything here gives the
   * rows back, but because its wish never changed and the column has room.
   * Unfolding takes them again, subject to the budget: a column that filled up
   * in the meantime gives back less than was asked, and the canvas never
   * overflows, which is the bug the old unfold had.
   *
   * ## The module keeps running, and every module is told
   *
   * Folding is not removing. The module's document stays in the frames layer
   * with everything in it — a scroll position, a half-typed line, a shell
   * session — for exactly the reason `Frames.tsx` exists: an iframe that leaves
   * the DOM is a document that has been destroyed, and there is no way to get
   * it back. A folded container's page is hidden the same way a container on another
   * canvas is hidden, which is a path this program has had since the beginning.
   *
   * What stood here argued against putting the fold on the wire: from inside,
   * a folded container cannot be told from one on a kehikko nobody is looking
   * at, so a module that stopped work on the strength of it would stop and
   * resume in cases it cannot detect. That half still holds, and is why
   * nothing is sent to the folded module ABOUT ITSELF — no message, no
   * `context.folded`, and its page goes on running.
   *
   * What changed it is the ask `selected` met before it (see `onSelect`): a
   * NEIGHBOUR needs the fact. A module about to point a neighbour at slide 6 has
   * to know whether that neighbour is in view, and one that unfolded it for a
   * walk-through has to know whether a person has moved it since, before it
   * puts things back. So since protocol 1.1.0 every row of
   * `context.containers` says `folded` — to every frame alike, composed in
   * `host/showing.ts` from the same `collapsed` this press writes — and a
   * module may ask for a fold with `view.fold` (`foldRef`, in
   * `useCanvasControls.ts`). A press here, that ask and an agent's
   * `fold_modules` are one write, `folded` in `shared/columns.ts`, and this
   * press is what wins over the other two.
   */
  const onCollapse = useCallback(
    (id: string, collapsed: boolean) => {
      const placements = open?.placements ?? []
      change({ placements: pressed(placements, id, collapsed) })
    },
    [change, open?.placements],
  )

  /**
   * Make a container a tile, or restore it: the collapse button when Settings › Appearance says it
   * makes a tile, and a tile's restore. A state like a fold (`tiledTo` in `shared/columns.ts`): the
   * width and the wish are left alone, so restoring returns it to exactly the size and place it had.
   */
  const onTile = useCallback(
    (id: string, tiled: boolean) => {
      const placements = open?.placements ?? []
      change({ placements: tiledTo(placements, tiled ? { tile: [id] } : { untile: [id] }) })
    },
    [change, open?.placements],
  )

  /**
   * Pick a container out as a target on this kehikko, or unpick it.
   *
   * ## Which axis this is
   *
   * There are now three things on this canvas that could all be called a
   * selection, and they are three different facts:
   *
   *   - `canvas.selection` is REFS — `gh#105`, `!44` — what somebody picked out
   *     of a tracker. It goes out in `kehikot.context` and every module is told.
   *   - `passage` is a place inside a document: a path, a page, a byte range.
   *   - This is which of the CONTAINERS arranged here are being aimed at. It is
   *     a fact about the canvas's own arrangement and about nothing else.
   *
   * The first two are claims about somebody's work and are answered by asking
   * what the work is. This one is answered by looking at the screen.
   *
   * ## It is written down, and the passage is not
   *
   * The passage essay in `App.tsx` argues transience, and the
   * argument is that a passage is a claim about a mutable file with nobody left
   * to renew it. Run the same test here and it comes out the other way: this is
   * a claim about the arrangement, the arrangement is exactly what this host
   * stores, and a container that has been picked out is still on the canvas
   * tomorrow. So it rides with the placement — see `selected` in
   * `server/projects/canvases.ts` for why it is a field on the row rather than a second
   * list beside it, which is what stops it ever naming a container that is not
   * there.
   *
   * ## The module was NOT told, and that was a decision; now every module is, and that is another
   *
   * What stood here argued, at length, against putting this on the wire, and
   * the argument is kept because half of it still holds. The pin went on the
   * wire because the host CHANGES WHAT IT SAYS to a pinned module, and silence
   * there manufactures a disagreement; a selected container is sent exactly
   * what an unselected one is sent, so there was no disagreement for a field
   * to prevent. And a module could not act on ITS OWN flag correctly: being
   * selected is a fact about somebody else's aim — an agent was pointed here —
   * and from inside there is no telling "an agent is about to work on me" from
   * "a person ticked a box last Tuesday and forgot". A module that changed its
   * behaviour on the strength of that would change behaviour in a case it
   * cannot detect the end of. All of that was about a module reading a flag
   * about itself, and it is still refused: there is no `context.selected`.
   *
   * What changed it was an ask the old paragraph had not met: "if user selects
   * x number of the modules then we should only show those modules'
   * checklist". That is not a module acting on being selected. It is a
   * CONSUMER — checklists, notes — narrowing its own material to what the
   * picked-out containers are showing, which needs two things the wire did not
   * carry: which containers are picked out, and what each shows. Both go out
   * now, to every module alike, as `context.containers`, composed in
   * `host/showing.ts`. The consumer offers a control in its own header to turn
   * the narrowing off, and when it is left empty it says which containers are
   * picked out — so the tick a person made last Tuesday is a tick they can see
   * as a ring on the canvas, read in the consumer's own sentence, and unpick.
   *
   * The pin's argument is honoured too, from the other side: nothing here
   * changes what the host says to a selected container. Every frame on the
   * kehikko is told the same list, and none is told anything special for being
   * in it. A protocol field that meant "you are the target" is still not
   * built, and the essay on `containerSchema` in the protocol's `wire.ts`
   * says why the two readings are different.
   */
  const onSelect = useCallback(
    (id: string, selected: boolean) => {
      const placements = (open?.placements ?? []).map((p) => (p.i === id ? { ...p, selected } : p))
      change({ placements })
    },
    [change, open?.placements],
  )

  /** Turn following-the-module's-height on or off for one container. */
  const onGrow = useCallback(
    (id: string, grow: boolean) => {
      const placements = (open?.placements ?? []).map((p) => (p.i === id ? { ...p, grow } : p))
      change({ placements })
    },
    [change, open?.placements],
  )

  return { onWritePrompt, onCollapse, onTile, onSelect, onGrow }
}
