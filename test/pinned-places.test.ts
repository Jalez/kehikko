import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createCanvas, deleteCanvas, listCanvases, open } from '../server/projects/canvases.ts'
import { epicsDir } from '../server/base/hostData.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { editPinnedPlaces, ensurePinnedPlaces, readPinnedPlaces } from '../server/projects/pinnedPlaces.ts'
import { editSpaces } from '../server/projects/spaces.ts'
import { addProject, forgetDescribed, forgetProject, type Project } from '../server/projects/projects.ts'
import { planJump, sameView, type Place } from '../src/shared/jump.ts'
import {
  isPinChord,
  labelOf,
  movedBy,
  movedOnto,
  normalTarget,
  followPin,
  pinnedHere,
  PINNED_SAYS,
  PINNED_MAX,
  placeOf,
  resolvePin,
  sameTarget,
  targetOf,
  type PinFacts,
  type PinTarget,
  type StoredPin,
} from '../src/shared/pinnedPlaces.ts'
import { pinEditSchema } from '../src/shared/pageEdits.ts'
import { doorSource } from './doorSource.ts'

/*
 * Pinned places: the rules (`src/shared/pinnedPlaces.ts`) and the store
 * (`server/projects/pinnedPlaces.ts`, a table in `frame.sqlite`): add, remove, order,
 * and pins whose project, kehikko, epic or parts are gone. The DOM of the
 * menu and the Pin button is `pinned-places-dom.test.tsx`; the bar's fit at
 * narrow widths is measured on bee (`dev/header-fit.drive.mjs`).
 */

describe('the rules', () => {
  const names = { project: 'CS-DEGREE', kehikko: 'Wide', epic: 'thesis', parts: { methods: 'methods', results: 'results' } }

  test('a label reads as the breadcrumb does', () => {
    expect(labelOf({ scope: 'epic', epic: 'thesis', parts: ['methods'], kehikko: 'k1' }, names)).toBe('CS-DEGREE › thesis › methods · Wide')
    expect(labelOf({ scope: 'epic', epic: 'thesis', parts: ['methods', 'results'], kehikko: 'k1' }, names)).toBe('CS-DEGREE › thesis › methods, results · Wide')
    expect(labelOf({ scope: 'epic', epic: 'thesis', parts: [], kehikko: null }, names)).toBe('CS-DEGREE › thesis')
    expect(labelOf({ scope: 'project', epic: null, parts: [], kehikko: 'k1' }, names)).toBe('CS-DEGREE › Root · Wide')
    expect(labelOf({ scope: 'epic', epic: null, parts: [], kehikko: 'k1' }, names)).toBe('CS-DEGREE › Root · Wide')
    /* A name not kept is said by its id. */
    expect(labelOf({ scope: 'epic', epic: 'x', parts: ['p'], kehikko: 'k9' }, { project: 'P', kehikko: null, epic: null, parts: {} })).toBe('P › x › p · k9')
  })

  test('one spelling of a place: parts sorted and unique, none on All epics', () => {
    expect(normalTarget({ project: 1, kehikko: 'k', epic: 'e', scope: 'epic', parts: ['b', 'a', 'b'] }).parts).toEqual(['a', 'b'])
    expect(normalTarget({ project: 1, kehikko: 'k', epic: 'e', scope: 'project', parts: ['a'] })).toEqual({ project: 1, kehikko: 'k', epic: null, scope: 'project', parts: [] })
    expect(sameTarget({ project: 1, kehikko: 'k', epic: 'e', scope: 'epic', parts: ['b', 'a'] }, { project: 1, kehikko: 'k', epic: 'e', scope: 'epic', parts: ['a', 'b'] })).toBe(true)
    expect(sameTarget({ project: 1, kehikko: 'k', epic: 'e', scope: 'epic', parts: [] }, { project: 2, kehikko: 'k', epic: 'e', scope: 'epic', parts: [] })).toBe(false)
  })

  test('the place on screen and a pin are the same place, both ways', () => {
    const here: Place = { project: 3, kehikko: 'k', epic: 'e', parts: ['b', 'a'], step: 4 }
    const target = targetOf(here)!
    expect(target).toEqual({ project: 3, kehikko: 'k', epic: 'e', scope: 'epic', parts: ['a', 'b'] })
    expect(sameView(placeOf(target), here)).toBe(true)
    expect(placeOf(target).step).toBeNull()
    expect(targetOf(null)).toBeNull()
    const all = targetOf({ project: 3, kehikko: 'k', epic: null, scope: 'project', parts: [], step: null })!
    expect(placeOf(all)).toEqual({ project: 3, kehikko: 'k', epic: null, scope: 'project', parts: [], step: null })
    const pins = [{ id: 7, target, label: '', stale: null, note: null }]
    expect(pinnedHere(pins, targetOf({ ...here, parts: ['a', 'b'] }))?.id).toBe(7)
    expect(pinnedHere(pins, targetOf({ ...here, parts: ['a'] }))).toBeNull()
  })

  test('a pin into another project goes by the same plan an agent’s jump takes', () => {
    const now: Place = { project: 1, kehikko: 'main', epic: 'share', parts: [], step: null }
    const pin = placeOf({ project: 2, kehikko: 'draft', epic: 'thesis', scope: 'epic', parts: ['ch1'] })
    const plan = planJump(
      { project: pin.project, kehikko: pin.kehikko!, epic: pin.epic!, parts: pin.parts },
      now,
      {
        projects: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }],
        kehikotOf: (p) => (p === 2 ? [{ key: 'draft', name: 'Draft' }] : [{ key: 'main', name: 'Main' }]),
        subjectOf: () => ({ epic: null, parts: [] }),
      },
    )
    expect(plan).toEqual({ kind: 'go', target: pin })
  })

  test('order: up, down, and dragged onto another row', () => {
    expect(movedBy([1, 2, 3], 2, -1)).toEqual([2, 1, 3])
    expect(movedBy([1, 2, 3], 2, 1)).toEqual([1, 3, 2])
    expect(movedBy([1, 2, 3], 1, -1)).toEqual([1, 2, 3])
    expect(movedBy([1, 2, 3], 3, 1)).toEqual([1, 2, 3])
    expect(movedOnto([1, 2, 3, 4], 4, 2)).toEqual([1, 4, 2, 3])
    expect(movedOnto([1, 2, 3, 4], 1, 3)).toEqual([2, 3, 1, 4])
    expect(movedOnto([1, 2, 3], 2, 2)).toEqual([1, 2, 3])
  })

  test('the chord is Alt+Shift+P, and never the Inbox’s Alt+Shift+N', () => {
    const k = (code: string, more: Partial<{ altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }> = {}) => ({ altKey: true, shiftKey: true, ctrlKey: false, metaKey: false, code, ...more })
    expect(isPinChord(k('KeyP'))).toBe(true)
    expect(isPinChord(k('KeyN'))).toBe(false)
    expect(isPinChord(k('KeyP', { metaKey: true }))).toBe(false)
    expect(isPinChord(k('KeyP', { shiftKey: false }))).toBe(false)
  })

  test('the wire takes a pin, an unpin or an order, and nothing else', () => {
    expect(pinEditSchema.safeParse({ pin: { project: 1, kehikko: 'k', epic: null, scope: 'epic', parts: [] } }).success).toBe(true)
    expect(pinEditSchema.safeParse({ unpin: 3 }).success).toBe(true)
    expect(pinEditSchema.safeParse({ repin: 3 }).success).toBe(true)
    expect(pinEditSchema.safeParse({ order: [3, 1] }).success).toBe(true)
    expect(pinEditSchema.safeParse({ pin: { project: 1, kehikko: 'k', epic: null, scope: 'epic', parts: [], label: '<b>' } }).success).toBe(false)
    expect(pinEditSchema.safeParse({ unpin: 3, order: [] }).success).toBe(false)
    expect(pinEditSchema.safeParse({ order: Array.from({ length: PINNED_MAX + 1 }, (_, i) => i + 1) }).success).toBe(false)
  })

  describe('a stored pin, now', () => {
    const stored: StoredPin = {
      id: 1,
      target: { project: 5, kehikko: 'k1', epic: 'thesis', scope: 'epic', parts: ['methods', 'results'] },
      names: { project: 'CS-DEGREE', kehikko: 'Wide', epic: 'Thesis', parts: { methods: 'Methods', results: 'Results' } },
    }
    type Node = { id: string; name: string; children: Node[] }
    const node = (id: string, name: string, children: Node[] = []): Node => ({ id, name, children })
    const thesisNode = (parts = [node('methods', 'Methods'), node('results', 'Results')]) => node('thesis', 'Thesis', parts)
    const facts = (over: Partial<PinFacts> = {}): PinFacts => ({
      project: { id: 5, name: 'CS-DEGREE', missing: false },
      kehikot: new Map([['k1', 'Wide']]),
      tree: [thesisNode()],
      ...over,
    })

    test('everything there: gone to as it is, named as things are called now', () => {
      const now = resolvePin(stored, facts({ kehikot: new Map([['k1', 'Wider']]) }))
      expect(now).toEqual({ id: 1, target: normalTarget(stored.target), label: 'CS-DEGREE › Thesis › Methods, Results · Wider', stale: null, note: null })
    })
    test('the project gone: stale, named as it was', () => {
      expect(resolvePin(stored, facts({ project: null })).stale).toBe('CS-DEGREE is no longer a project here.')
    })
    test('the folder gone', () => {
      expect(resolvePin(stored, facts({ project: { id: 5, name: 'CS-DEGREE', missing: true } })).stale).toBe('The folder of CS-DEGREE is gone.')
    })
    test('the kehikko gone', () => {
      const now = resolvePin(stored, facts({ kehikot: new Map() }))
      expect(now.stale).toBe('The kehikko Wide is gone.')
      expect(now.label).toBe('CS-DEGREE › Thesis › Methods, Results · Wide')
    })
    test('the epic gone', () => {
      const now = resolvePin(stored, facts({ tree: [] }))
      expect(now.stale).toBe('The space Thesis is gone.')
      /* The way out: the project's Root, on the same kehikko. */
      expect(now.instead).toEqual({ target: { project: 5, kehikko: 'k1', epic: null, scope: 'project', parts: [] }, label: 'CS-DEGREE › Root · Wide' })
    })
    test('some parts gone: the rest kept, and said', () => {
      const now = resolvePin(stored, facts({ tree: [thesisNode([node('results', 'Results')])] }))
      expect(now.stale).toBeNull()
      expect(now.target.parts).toEqual(['results'])
      expect(now.note).toBe('Methods is gone from the space; the rest are kept.')
    })
    test('every part gone: stale', () => {
      const now = resolvePin(stored, facts({ tree: [thesisNode([])] }))
      expect(now.stale).toBe('Methods and Results are gone from the space.')
      expect(now.instead?.target).toEqual({ project: 5, kehikko: 'k1', epic: 'thesis', scope: 'epic', parts: [] })
    })
    test('a project found again under a new id keeps the pin', () => {
      expect(resolvePin(stored, facts({ project: { id: 9, name: 'CS-DEGREE', missing: false } })).target.project).toBe(9)
    })
    test('a tree that cannot be read says nothing is gone', () => {
      const now = resolvePin(stored, facts({ tree: null }))
      expect(now.stale).toBeNull()
      expect(now.target).toEqual(normalTarget(stored.target))
    })
  })

  describe('a pin follows its space by id', () => {
    const facts = (tree: PinFacts['tree']): PinFacts => ({ project: { id: 3, name: 'kollekti', missing: false }, kehikot: new Map([['d', 'Design']]), tree })
    type Node = { id: string; name: string; children: Node[] }
    const n = (id: string, name: string, children: Node[] = []): Node => ({ id, name, children })
    const pinOf = (target: Omit<PinTarget, 'project' | 'kehikko'>, epic: string | null = null): StoredPin => ({
      id: 4,
      target: { project: 3, kehikko: 'd', ...target },
      names: { project: 'kollekti', kehikko: 'Design', epic, parts: {} },
    })

    test('a space moved up from a part, with no epic record, is there (the reported pin)', () => {
      /* hippos-3d was a part of cleaning-up-permissions, then moved to the top: it holds no epic of its own. */
      const tree = [n('cleaning-up-permissions', 'Cleaning up permissions'), n('hippos-3d', 'Hippos 3D', [n('athletes', 'Athletes')])]
      const now = followPin(pinOf({ epic: 'hippos-3d', scope: 'epic', parts: [] }), facts(tree))
      expect(now.place.stale).toBeNull()
      expect(now.place.label).toBe('kollekti › Hippos 3D · Design')
      expect(now.place.target).toEqual({ project: 3, kehikko: 'd', epic: 'hippos-3d', scope: 'epic', parts: [] })
      /* Its name is learnt and kept for the day it is gone. */
      expect(now.follow?.names.epic).toBe('Hippos 3D')
    })

    test('moved under another space: followed there, and stored so', () => {
      const tree = [n('auth', 'Auth'), n('billing', 'Billing', [n('login', 'Login')])]
      const now = followPin(pinOf({ epic: 'auth', scope: 'epic', parts: ['login'] }), facts(tree))
      expect(now.place.stale).toBeNull()
      expect(now.place.target).toEqual({ project: 3, kehikko: 'd', epic: 'billing', scope: 'epic', parts: ['login'] })
      expect(now.place.label).toBe('kollekti › Billing › Login · Design')
      expect(now.follow?.target).toEqual(now.place.target)
    })

    test('moved deeper: the path is kept beside epic and parts', () => {
      const tree = [n('auth', 'Auth'), n('billing', 'Billing', [n('invoices', 'Invoices', [n('login', 'Login')])])]
      const now = followPin(pinOf({ epic: 'auth', scope: 'epic', parts: ['login'] }), facts(tree))
      expect(now.place.stale).toBeNull()
      expect(now.place.target).toEqual({ project: 3, kehikko: 'd', epic: 'billing', scope: 'epic', parts: ['invoices'], space: ['billing', 'invoices', 'login'] })
      expect(now.place.label).toBe('kollekti › Billing › Invoices › Login · Design')
    })

    test('a deep space moved to the top', () => {
      const tree = [n('billing', 'Billing', [n('invoices', 'Invoices')]), n('login', 'Login')]
      const now = followPin(pinOf({ epic: 'billing', scope: 'epic', parts: ['invoices'], space: ['billing', 'invoices', 'login'] }), facts(tree))
      expect(now.place.target).toEqual({ project: 3, kehikko: 'd', epic: 'login', scope: 'epic', parts: [] })
      expect(placeOf(now.place.target).space).toBeUndefined()
    })

    test('renamed: the same id, named as it is called now, nothing written when nothing changed', () => {
      const first = followPin(pinOf({ epic: 'auth', scope: 'epic', parts: [] }, 'Auth'), facts([n('auth', 'Sign-in')]))
      expect(first.place.stale).toBeNull()
      expect(first.place.label).toBe('kollekti › Sign-in · Design')
      expect(first.follow?.names.epic).toBe('Sign-in')
      expect(followPin(first.follow!, facts([n('auth', 'Sign-in')])).follow).toBeNull()
    })

    test('gone only when no space has its id; then the nearest space it was in', () => {
      const tree = [n('billing', 'Billing', [n('invoices', 'Invoices')])]
      const now = followPin(
        { ...pinOf({ epic: 'billing', scope: 'epic', parts: ['invoices'], space: ['billing', 'invoices', 'refunds'] }, 'Billing'), names: { project: 'kollekti', kehikko: 'Design', epic: 'Billing', parts: { invoices: 'Invoices' }, spaces: { refunds: 'Refunds' } } },
        facts(tree),
      )
      expect(now.place.stale).toBe('The space Refunds is gone.')
      expect(now.place.instead).toEqual({ target: { project: 3, kehikko: 'd', epic: 'billing', scope: 'epic', parts: ['invoices'] }, label: 'kollekti › Billing › Invoices · Design' })
      /* What it was is not written over while it is gone. */
      expect(now.follow?.target ?? null).toBeNull()
    })

    test('a pin and the place on screen deeper than epic and parts are the same place', () => {
      const here: Place = { project: 3, kehikko: 'd', epic: 'billing', parts: ['invoices'], space: ['billing', 'invoices', 'login'], step: null }
      const target = targetOf(here)!
      expect(target.space).toEqual(['billing', 'invoices', 'login'])
      expect(sameTarget(target, { ...target, space: undefined })).toBe(false)
      expect(placeOf(target).space).toEqual(['billing', 'invoices', 'login'])
    })

    test('unpinning never says delete: the key is drawn as a key', () => {
      expect(PINNED_SAYS.unpinKey).not.toMatch(/delete/i)
      expect(PINNED_SAYS.unpinRow('kollekti › Hippos 3D')).toBe('Unpin kollekti › Hippos 3D')
      expect(PINNED_SAYS.unpinRow('x')).not.toMatch(/delete|remove/i)
    })
  })
})

/* ------------------------------------------------------------ the store */

let db: Database
let folders: string[]
let a: Project
let b: Project

function aProject(name: string, epics: Record<string, unknown>): Project {
  const outer = mkdtempSync(join(tmpdir(), 'kehikko-pins-'))
  folders.push(outer)
  const folder = join(outer, name)
  mkdirSync(epicsDir(folder), { recursive: true })
  for (const [slug, epic] of Object.entries(epics)) writeFileSync(join(epicsDir(folder), `${slug}.json`), JSON.stringify(epic))
  const added = addProject(db, folder, name)
  if (!added.ok) throw new Error(added.why)
  return added.project
}

beforeEach(() => {
  db = open(':memory:')
  ensurePinnedPlaces(db)
  folders = []
  a = aProject('CS-DEGREE', {
    thesis: { slug: 'thesis', title: 'thesis', steps: [], parts: [{ id: 'methods', name: 'methods' }, { id: 'results', name: 'results' }] },
  })
  b = aProject('Paper', { draft: { slug: 'draft', title: 'Draft', steps: [] } })
  createCanvas(db, 'Wide', a.id, 'wide')
  createCanvas(db, 'Main', b.id, 'main')
})
afterEach(() => {
  db.close()
  for (const folder of folders) rmSync(folder, { recursive: true, force: true })
})

const pin = (target: PinTarget) => {
  const done = editPinnedPlaces(db, { pin: target })
  if (!done.ok) throw new Error(done.why)
  return done.pinned
}
const thesis = (parts: string[] = ['methods']): PinTarget => ({ project: a.id, kehikko: 'wide', epic: 'thesis', scope: 'epic', parts })
const draft = (): PinTarget => ({ project: b.id, kehikko: 'main', epic: 'draft', scope: 'epic', parts: [] })

describe('the store', () => {
  test('starts empty, and a pin is read back with its label', () => {
    expect(readPinnedPlaces(db)).toEqual([])
    const pinned = pin(thesis())
    expect(pinned.map((one) => [one.label, one.stale, one.note])).toEqual([['CS-DEGREE › thesis › methods · Wide', null, null]])
    expect(readPinnedPlaces(db)).toEqual(pinned)
  })

  test('newest first; the same place twice is one pin', () => {
    pin(thesis())
    pin(draft())
    pin({ project: a.id, kehikko: 'wide', epic: null, scope: 'project', parts: [] })
    const pinned = pin(thesis(['methods']))
    expect(pinned.map((one) => one.label)).toEqual(['CS-DEGREE › Root · Wide', 'Paper › Draft · Main', 'CS-DEGREE › thesis › methods · Wide'])
  })

  test('unpin removes that one and only that one', () => {
    pin(thesis())
    const [newest] = pin(draft())
    const done = editPinnedPlaces(db, { unpin: newest!.id })
    expect(done.ok && done.pinned.map((one) => one.label)).toEqual(['CS-DEGREE › thesis › methods · Wide'])
    /* Unpinning what is not there changes nothing. */
    expect(editPinnedPlaces(db, { unpin: 999 }).ok).toBe(true)
    expect(readPinnedPlaces(db)).toHaveLength(1)
  })

  test('an order is kept; ids it leaves out keep their turn after it, unknown ids are ignored', () => {
    pin(thesis())
    pin(draft())
    const [one, two, three] = pin(thesis(['results'])).map((p) => p.id) as [number, number, number]
    let done = editPinnedPlaces(db, { order: [three, two, one] })
    expect(done.ok && done.pinned.map((p) => p.id)).toEqual([three, two, one])
    done = editPinnedPlaces(db, { order: [one, 404] })
    expect(done.ok && done.pinned.map((p) => p.id)).toEqual([one, three, two])
    /* A new pin still comes first. */
    const after = pin({ project: b.id, kehikko: null, epic: null, scope: 'epic', parts: [] })
    expect(after[0]!.label).toBe('Paper › Root')
  })

  test('a pin of a project this host does not hold is refused', () => {
    const done = editPinnedPlaces(db, { pin: { ...draft(), project: 999 } })
    expect(done.ok).toBe(false)
  })

  test('pins are capped', () => {
    for (let i = 0; i < PINNED_MAX; i++) pin({ project: a.id, kehikko: `k${i}`, epic: null, scope: 'epic', parts: [] })
    const done = editPinnedPlaces(db, { pin: draft() })
    expect(done.ok).toBe(false)
  })

  describe('stale targets', () => {
    test('a kehikko removed: greyed with the reason, and still unpinnable', () => {
      pin(draft())
      createCanvas(db, 'Other', b.id, 'other')
      expect(deleteCanvas(db, listCanvases(db).find((c) => c.key === 'main')!.id)).toBe('deleted')
      const [gone] = readPinnedPlaces(db)
      expect(gone!.stale).toBe('The kehikko Main is gone.')
      const done = editPinnedPlaces(db, { unpin: gone!.id })
      expect(done.ok && done.pinned).toEqual([])
    })

    test('an epic deleted', () => {
      pin(thesis())
      expect(editSpaces(a.path, { remove: { path: ['thesis'], confirm: true } }).outcome).toBe('changed')
      /* The pin is of methods, which went with thesis; the way out is the project's Root. */
      const [gone] = readPinnedPlaces(db)
      expect(gone!.stale).toBe('The space methods is gone.')
      expect(gone!.instead?.label).toBe('CS-DEGREE › Root · Wide')
    })

    test('one part removed keeps the other', () => {
      pin(thesis(['methods', 'results']))
      expect(editSpaces(a.path, { remove: { path: ['thesis', 'methods'], confirm: true } }).outcome).toBe('changed')
      const [now] = readPinnedPlaces(db)
      expect(now!.stale).toBeNull()
      expect(now!.target.parts).toEqual(['results'])
      expect(now!.note).toBe('methods is gone from the space; the rest are kept.')
      expect(now!.label).toBe('CS-DEGREE › thesis › methods, results · Wide')
    })

    test('a part moved to the top of the tree, with no epic record of its own, is followed (the reported pin)', () => {
      const [pinned] = pin(thesis(['methods']))
      expect(editSpaces(a.path, { move: { path: ['thesis', 'methods'], parent: [] } }).path).toEqual(['methods'])
      const [now] = readPinnedPlaces(db)
      expect(now!.stale).toBeNull()
      expect(now!.target).toEqual({ project: a.id, kehikko: 'wide', epic: 'methods', scope: 'epic', parts: [] })
      expect(now!.label).toBe('CS-DEGREE › methods · Wide')
      /* Stored so: read again, it says the same, and pinning the place on screen there is the same pin. */
      expect(readPinnedPlaces(db)).toEqual([now!])
      const again = pin({ project: a.id, kehikko: 'wide', epic: 'methods', scope: 'epic', parts: [] })
      expect(again.map((one) => one.id)).toEqual([pinned!.id])
    })

    test('a space pinned at the top that holds no epic record is not gone', () => {
      expect(editSpaces(a.path, { move: { path: ['thesis', 'methods'], parent: [] } }).path).toEqual(['methods'])
      const [now] = pin({ project: a.id, kehikko: 'wide', epic: 'methods', scope: 'epic', parts: [] })
      expect(now!.stale).toBeNull()
    })

    test('a space removed: gone, and the way out is the space it was in', () => {
      pin(thesis(['methods']))
      expect(editSpaces(a.path, { remove: { path: ['thesis', 'methods'], confirm: true } }).outcome).not.toBe('declined')
      const [gone] = readPinnedPlaces(db)
      expect(gone!.stale).toBe('The space methods is gone.')
      expect(gone!.instead?.label).toBe('CS-DEGREE › thesis · Wide')
      const done = editPinnedPlaces(db, { repin: gone!.id })
      expect(done.ok && done.pinned.map((one) => [one.label, one.stale])).toEqual([['CS-DEGREE › thesis · Wide', null]])
    })

    test('across projects: a pin reads its own project’s tree, whichever is open', () => {
      editSpaces(b.path, { create: { parent: ['draft'], name: 'Intro' } })
      const intro = readPinnedPlaces(db).length
      expect(intro).toBe(0)
      pin({ project: b.id, kehikko: 'main', epic: 'draft', scope: 'epic', parts: ['intro'] })
      /* A space of the same id in the other project changes nothing. */
      editSpaces(a.path, { create: { parent: [], name: 'Intro' } })
      expect(editSpaces(b.path, { move: { path: ['draft', 'intro'], parent: [] } }).path).toEqual(['intro'])
      const [now] = readPinnedPlaces(db)
      expect(now!.stale).toBeNull()
      expect(now!.target).toEqual({ project: b.id, kehikko: 'main', epic: 'intro', scope: 'epic', parts: [] })
      expect(now!.label).toBe('Paper › Intro · Main')
    })

    test('a project forgotten', () => {
      pin(draft())
      expect(forgetProject(db, b.id).ok).toBe(true)
      const [gone] = readPinnedPlaces(db)
      expect(gone!.stale).toBe('Paper is no longer a project here.')
      expect(gone!.label).toBe('Paper › Draft · Main')
    })

    test('a project folder gone', () => {
      pin(draft())
      rmSync(b.path, { recursive: true, force: true })
      /* What the folder's watch tells the projects a moment later (`described`), told at once. */
      forgetDescribed()
      expect(readPinnedPlaces(db)[0]!.stale).toBe('The folder of Paper is gone.')
    })
  })
})

describe('the door', () => {
  const door = (): Door => ({
    db,
    which: () => ({ ok: false, why: 'No page has a kehikko open.' }) as never,
    wake: () => {},
    epicsChanged: () => {},
    dispositionsChanged: () => {},
    seen: async () => [],
  })

  test('my_place lists the pinned places, read-only, with what jump takes', async () => {
    pin(thesis())
    const done = await call('my_place', {}, door())
    expect(done.text).toContain('pinned places (theirs; read-only')
    expect(done.text).toContain(`1. CS-DEGREE › thesis › methods · Wide (jump { project: ${JSON.stringify(a.path)}, kehikko: "wide", epic: "thesis", parts: ["methods"] })`)
  })

  test('no door tool pins or unpins: the door never reaches the store’s writer', async () => {
    const source = doorSource()
    expect(source).not.toMatch(/editPinnedPlaces/)
  })
})
