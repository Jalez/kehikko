import { useMemo, useState } from 'react'
import type { Layout } from 'react-grid-layout'

import type { Placement } from '../shared/canvases.ts'
import { arranged as settledOn, drawnWidth, mostFor, mostUp } from '../shared/columns.ts'
import { CANVAS_ROWS, MIN_W } from '../shared/fit.ts'
import { foldsOnlyChanged } from '../host/switching.ts'

export interface LaidDeps {
  openId: number | null
  /** Every placement of the open kehikko: the containers. */
  containers: readonly Placement[]
  /** The fold glide, from `useDragResize`. */
  glide: () => void
  /** Which container's top edge a hand is pulling, from `useDragResize`. */
  pulling: string | null
}

/** The arrangement as the grid is given it, and the glide of a fold. */
export function useLaid({ openId, containers, glide, pulling }: LaidDeps): Layout[] {
  const placements = containers
  /*
   * A fold or an unfold glides, whoever asked for it — the person's press, an
   * agent at the door, a module's `view.fold` — so it is noticed here, where
   * all three arrive, rather than at each press. Worked out during the render
   * (React's own pattern for state derived from a change) because the glide
   * must be switched on in the SAME commit as the new heights: a transition
   * turned on a commit later starts after the change it was meant to animate.
   * Only the open kehikko's own folds: a switch changes them all, and is not
   * a fold.
   */
  const [foldsSeen, setFoldsSeen] = useState<{ open: number | null; placements: readonly Placement[] }>({ open: openId, placements })
  if (foldsSeen.open !== openId || foldsSeen.placements !== placements) {
    setFoldsSeen({ open: openId, placements })
    if (foldsSeen.open === openId && foldsOnlyChanged(foldsSeen.placements, placements)) glide()
  }

  /*
   * The arrangement as the grid is given it, with one thing added: how tall
   * each container is allowed to become.
   *
   * `maxH` is what makes the bottom of a column something a person FEELS. The
   * resize handle is constrained by it — `calcWH` clamps `h` to `maxH` and the
   * handle's travel is bounded by `mixinResizable` — so pulling a container
   * down past what its column can pay simply does not move any further, which
   * is exactly what happens when you pull one past the last column. The
   * alternative is a handle that travels, a container that grows, and a snap
   * back to a smaller size on release: the same rule, discovered instead of
   * felt.
   *
   * It agrees with `onResize` by construction rather than by care, because
   * `mostFor` is `granted` asked with this container wishing for the whole
   * canvas — see `columns.ts`. A `maxH` computed separately would eventually
   * stop somewhere nothing happens.
   *
   * Recomputed whenever the arrangement changes, which is what it is a fact
   * about. It is never written down: `onLayoutChange` builds its placements
   * field by field, so nothing of this reaches the database.
   *
   * And the arrangement is the one the grid will SETTLE on — every height
   * its stored wish is granted, at the top edge compaction gives it
   * (`arranged` in `columns.ts`) — so a kehikko is drawn where it ends up, on its first frame.
   */
  return useMemo(
    () =>
      settledOn(containers).map(
        (one) =>
          ({
            ...one,
            /* A bottom edge travels as far as the column below can pay; a top
               edge as far as the containers on top can spare. */
            maxH: pulling === one.i ? Math.min(CANVAS_ROWS, one.h + mostUp(containers, one.i)) : mostFor(containers, one.i),
            /* A tile is drawn at a tile's width and is not resized: its own `w` is what it is restored to. */
            ...(one.tiled ? { w: drawnWidth(one), isResizable: false } : {}),
            /* No narrower than one of the old twelve columns (`MIN_W` in
               `fit.ts`), so twenty-four columns add steps, not a sliver of a
               container whose header has nowhere to go. One already narrower
               is not widened by being drawn. */
            minW: Math.min(MIN_W, drawnWidth(one)),
          }) as Layout,
      ),
    [containers, pulling],
  )
}
