import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'

import { epicSlugs } from '../server/projects/holdings.ts'
import { createCanvas, open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'
import { namerFor } from '../server/inbox/inboxText.ts'
import { spaceOfRecord } from '../server/messages/doorPlaces.ts'
import { placeWords } from '../src/shared/activity.ts'
import { placeGone } from '../src/shared/inbox.ts'
import { followPin, placeOf, type StoredPin } from '../src/shared/pinnedPlaces.ts'
import { spaceNamed } from '../src/shared/spaceAddress.ts'
import { spaceOfPlace, spacePathNow } from '../src/shared/spaces.ts'
import { shiftedProject, type Shifted, type ShiftedProject } from './shiftedSpaces.ts'

/*
 * EVERY path that resolves a space, run against one project whose spaces have moved, nested and been renamed since
 * something recorded where they were (`shiftedSpaces.ts`). The class of bug: a record resolved by the epic FILES
 * instead of the tree of spaces, so a space that is still there reads as gone, opens nowhere or is named as it was.
 * The person found one (a pin to a space moved up from a part would not open); this is so the next one is found here.
 *
 * Each resolver is asked about every shifted space as a record made BEFORE the shift names it, and must answer where
 * the tree has it NOW and what it is called now; and about a removed space, which it must say is gone.
 *
 * A new way of resolving a space goes in `RESOLVERS` below. `dev/space-records-check.ts` fails on a new caller of the
 * epic-file readers that is not listed with its reason, so a new resolver cannot quietly read the files instead.
 */

/* Made when the file loads, so each space is a test of its own. */
const fx: ShiftedProject = shiftedProject()
let db: Database
let project: Project

beforeAll(() => {
  db = open(':memory:')
  const added = addProject(db, fx.root, fx.name)
  if (!added.ok) throw new Error(added.why)
  project = added.project
  createCanvas(db, 'Wide', project.id, 'wide')
})
afterAll(() => {
  db.close()
  fx.drop()
})

/** A place as an Inbox item, a pin or a conversation's record says it: epic and parts, and the path when deeper. */
const recordOf = (before: Shifted['before']) => ({ epic: before.epic, parts: before.parts, space: before.space })

/** A record made where a space is NOW, as the place on screen names it: the top space as epic, the next as its part. */
const here = (path: string[]): Shifted['before'] => ({ epic: path[0]!, parts: path.length > 1 ? [path[1]!] : [], space: path })

/** What the Inbox's server checks a place against (`inboxWiring.ts`, `present`): the epics and the tree. */
const present = () => ({ kehikot: new Set(['wide']), epics: epicSlugs(fx.root), tree: fx.tree() })

interface Resolver {
  /** Who uses it, in words. */
  name: string
  /** Where a record made before the shift is now: its path, or null for gone. */
  where?: (before: Shifted['before']) => string[] | null
  /** Whether it says the record's space is gone. */
  gone?: (before: Shifted['before']) => boolean
  /** What it calls the space, as it is now; checked to say the current name. */
  words?: (one: Shifted) => string
}

const RESOLVERS: Resolver[] = [
  {
    name: 'a space by its id (jump, edit_space, describe, the map)',
    where: (before) => {
      const found = spaceNamed(fx.tree(), { id: before.space.at(-1)! })
      return found.ok ? found.ids : null
    },
  },
  {
    name: "a conversation's recorded place (my_place, messages, starts)",
    where: (before) => spaceOfRecord(recordOf(before), [...fx.tree()]),
  },
  {
    name: "an Inbox item's place (the spaces' dots, Go to it, the parent's watch)",
    where: (before) => spaceOfPlace(recordOf(before), [...fx.tree()]),
  },
  {
    name: "an Inbox item's path, followed (Go to it, the check on a report)",
    where: (before) => spacePathNow(before.space, before, fx.tree()),
  },
  {
    name: 'the Inbox closing what is gone (`retire`)',
    gone: (before) => placeGone(recordOf(before), present()),
  },
  {
    name: 'a pin (the Pinned menu)',
    where: (before) => {
      const stored: StoredPin = {
        id: 1,
        target: { project: project.id, kehikko: 'wide', epic: before.epic, scope: 'epic', parts: before.parts, ...(before.space.length > 2 ? { space: before.space } : {}) },
        names: { project: fx.name, kehikko: 'Wide', epic: null, parts: {} },
      }
      const now = followPin(stored, { project: { id: project.id, name: fx.name, missing: false }, kehikot: new Map([['wide', 'Wide']]), tree: fx.tree() })
      if (now.place.stale) return null
      const place = placeOf(now.place.target)
      return place.space ?? [place.epic!, ...place.parts]
    },
  },
  {
    name: "an Inbox item's place in words (read_canvas, read_inbox)",
    /* Placed where it is now, as a module reports it after the move: its epic and parts, and the path. */
    words: (one) => placeWords({ epic: one.now.path[0]!, parts: one.now.path.length > 1 ? [one.now.path.at(-1)!] : [], space: one.now.path }, namerFor(db, project.id)),
  },
]

describe('the fixture', () => {
  test('every kind of shift is in it, and each space is still in the tree', () => {
    expect(fx.spaces.map((one) => one.how)).toEqual([
      'a part moved up to the top',
      'a part moved under another epic',
      'a part moved deeper',
      'a deep space moved to the top',
      'a deep space renamed',
      'an epic renamed',
      'a part renamed',
      'an epic moved under another',
      'a part that stayed put',
    ])
    /* The reported shape: at the top, and no epic file of its own. */
    const up = fx.spaces[0]!
    expect(up.now.path).toEqual(['methods'])
    expect(epicSlugs(fx.root)?.has('methods')).toBe(false)
  })
})

/*
 * Gaps found and not yet fixed, by resolver and shift: each must STILL fail, so the day it is fixed this says to take it
 * off the list (and the day a new one appears, it is red above). Never add one without a note of who fixes it.
 */
const KNOWN: Record<string, string> = {
  "an Inbox item's place in words (read_canvas, read_inbox) > a part moved deeper":
    'a space deeper than epic and part is named by position (`namerFor`); to be named by id anywhere in the tree (after #917)',
}

for (const resolver of RESOLVERS) {
  describe(resolver.name, () => {
    for (const it of fx.spaces) {
      const known = KNOWN[`${resolver.name} > ${it.how}`]
      if (known) {
        test(`${it.how}: ${it.before.space.join('/')} — KNOWN: ${known}`, () => {
          expect(() => resolver.words?.(it) ?? '').not.toThrow()
          const said = resolver.words ? resolver.words(it) : ''
          expect(said.includes(it.now.name) ? 'fixed: take it off KNOWN' : 'still wrong').toBe('still wrong')
        })
        continue
      }
      test(`${it.how}: ${it.before.space.join('/')}`, () => {
        /* Recorded before the shift, and recorded where it is now (as the place on screen names it, which the pin took). */
        for (const record of [it.before, here(it.now.path)]) {
          if (resolver.where) expect({ record, at: resolver.where(record) }).toEqual({ record, at: it.now.path })
          if (resolver.gone) expect({ record, gone: resolver.gone(record) }).toEqual({ record, gone: false })
        }
        if (resolver.words) expect(resolver.words(it)).toContain(it.now.name)
      })
    }
    if (resolver.where || resolver.gone) {
      test('a removed space is gone', () => {
        if (resolver.where) expect(resolver.where(fx.gone.before)).toBeNull()
        if (resolver.gone) expect(resolver.gone(fx.gone.before)).toBe(true)
      })
    }
  })
}
