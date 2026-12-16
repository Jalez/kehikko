import type { Database } from 'bun:sqlite'

import { followSubjects } from './canvases.ts'
import { type FinishedSpaces } from './checkoutCare.ts'
import { followParentAsks, followPaths, followQuiet } from './followPaths.ts'
import { keep } from './kehikot.ts'
import { type LinkMarks } from './linkMarks.ts'
import { listProjects } from './projects.ts'
import type { SpaceChange } from './spaceChanges.ts'
import { type SpaceCheckoutRows } from './spaceCheckoutRows.ts'
import { type SpaceKehikot } from './spaceKehikot.ts'
import { followSpaceLinks } from './spaceLinks.ts'
import { type SpacePlanKeys } from './spacePlanKeys.ts'

/** The stores that keep something of a space by its path and follow it themselves. */
export interface SpaceKeepers {
  checkouts: Pick<SpaceCheckoutRows, 'follow'>
  kehikot: Pick<SpaceKehikot, 'follow'>
  planKeys: Pick<SpacePlanKeys, 'follow'>
  linkMarks: Pick<LinkMarks, 'follow'>
  finished: Pick<FinishedSpaces, 'follow'>
}

/**
 * What this host keeps of a space by its PATH, told of each move or removal (`spaceChanged`), so nothing is left at a
 * path the space no longer has. Every table that keeps a space's path is listed in `test/space-followers.test.ts`,
 * which moves a space under one row of each and fails on any row still naming the old path: a new store is either
 * followed here or said there to resolve its path by id when read.
 *
 * Each follower runs even when one before it throws (`spaceChanged` says the first failure).
 */
export function spaceFollowers(db: Database, keepers: SpaceKeepers): (root: string, change: SpaceChange) => void {
  return (root, change) => {
    const steps: (() => void)[] = [
      () => keepers.checkouts.follow(root, change),
      () => keepers.kehikot.follow(root, change),
      () => keepers.planKeys.follow(root, change),
      () => {
        /* The project's links between spaces follow too, and their marks with them. `spaceLinks.ts`. */
        const said = followSpaceLinks(root, change)
        const uid = listProjects(db).find((one) => one.path === root)?.uid
        if (uid && (said.removed.length || said.moved.length)) keepers.linkMarks.follow(uid, said)
        /* The spaces the person finished follow too. `checkoutCare.ts`. */
        if (uid) keepers.finished.follow(uid, change)
        /* And the Keeps said to a quiet folder of its checkout. `followPaths.ts`. */
        if (uid) followQuiet(db, uid, change)
      },
      /* And a project standing in a moved space stands in it where it is now. `followSubjects` in `canvases.ts`. */
      () => {
        for (const id of followSubjects(db, root, change)) keep(db, id)
      },
      /* A parent space's row (its switches, log, limits), the starts made in a space, and what a parent asked about a
         sub-space (its watches and queued starts) follow it too. `followPaths.ts`. */
      () => {
        for (const one of listProjects(db).filter((project) => project.path === root)) {
          followPaths(db, 'space_parents', one.id, change, true)
          followPaths(db, 'agent_starts', one.id, change, false)
          followParentAsks(db, one.id, change)
        }
      },
    ]
    let first: unknown = null
    for (const step of steps) {
      try {
        step()
      } catch (error) {
        first ??= error
      }
    }
    if (first) throw first
  }
}
