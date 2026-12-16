import { describe, expect, test } from 'bun:test'

import { planGo, type Here, type Target } from '../src/host/goToPlace.ts'

/** Pressing an Inbox item goes to where it happened, as far as there is anywhere to go. */

const DESIGN = { key: 'k-design', name: 'Design', modules: ['kehikot.claude', 'kehikot.paper'] }
const REVIEWS = { key: 'k-reviews', name: 'Reviews', modules: ['kehikot.checklist'] }
const target = (more: Partial<Target> = {}): Target => ({ project: 3, kehikot: [DESIGN, REVIEWS], epics: ['kiosk', 'tables'], ...more })
const here = (more: Partial<Here> = {}): Here => ({ project: 3, epic: 'kiosk', parts: [], kehikko: 'k-design', ...more })
const claude = (place?: { epic?: string; parts?: string[]; kehikko?: string; space?: string[] }) => ({
  module: 'kehikot.claude',
  name: 'Claude',
  ...(place ? { place } : {}),
})

describe('planGo', () => {
  test('same kehikko and epic: only the container is lit', () => {
    expect(planGo(claude({ epic: 'kiosk', kehikko: 'k-design' }), here(), target())).toEqual({
      steps: [{ kind: 'highlight', module: 'kehikot.claude' }],
      note: null,
    })
  })

  test('another epic: the epic is switched, then the container lit', () => {
    expect(planGo(claude({ epic: 'tables', kehikko: 'k-design' }), here(), target()).steps).toEqual([
      { kind: 'epic', epic: 'tables', parts: [] },
      { kind: 'highlight', module: 'kehikot.claude' },
    ])
  })

  test('the same epic with other parts picked: the parts are set to the place\'s', () => {
    expect(planGo(claude({ epic: 'kiosk', parts: ['p1'], kehikko: 'k-design' }), here(), target()).steps[0]).toEqual({
      kind: 'epic',
      epic: 'kiosk',
      parts: ['p1'],
    })
    expect(planGo(claude({ epic: 'kiosk', kehikko: 'k-design' }), here({ parts: ['p1'] }), target()).steps[0]).toEqual({
      kind: 'epic',
      epic: 'kiosk',
      parts: [],
    })
  })

  test('another kehikko: that kehikko is opened by its key, and the container lit there', () => {
    const plan = planGo(claude({ epic: 'kiosk', kehikko: 'k-design' }), here({ kehikko: 'k-reviews' }), target())
    expect(plan).toEqual({
      steps: [
        { kind: 'kehikko', key: 'k-design' },
        { kind: 'highlight', module: 'kehikot.claude' },
      ],
      note: null,
    })
  })

  test('another project: the project first, then every step there', () => {
    const plan = planGo(claude({ epic: 'tables', kehikko: 'k-design' }), here({ project: 5 }), target({ epics: null }))
    expect(plan.steps).toEqual([
      { kind: 'project', project: 3 },
      { kind: 'kehikko', key: 'k-design' },
      { kind: 'epic', epic: 'tables', parts: [] },
      { kind: 'highlight', module: 'kehikot.claude' },
    ])
  })

  test('a kehikko that is gone: as far as the epic, nothing lit, and it is said', () => {
    const plan = planGo(claude({ epic: 'tables', kehikko: 'k-gone' }), here(), target())
    expect(plan.steps).toEqual([{ kind: 'epic', epic: 'tables', parts: [] }])
    expect(plan.note).toContain('gone')
  })

  test('a module no longer on its kehikko: that kehikko and epic, nothing lit elsewhere, and it is said', () => {
    const plan = planGo(claude({ epic: 'tables', kehikko: 'k-reviews' }), here(), target())
    expect(plan.steps).toEqual([
      { kind: 'kehikko', key: 'k-reviews' },
      { kind: 'epic', epic: 'tables', parts: [] },
    ])
    expect(plan.note).toBe('Claude is not on Reviews any more, so nothing is lit.')
  })

  test('an epic the project no longer has: nothing moves, nothing is lit or opened, and it is said (#561)', () => {
    const plan = planGo(claude({ epic: 'old', kehikko: 'k-design' }), here(), target())
    expect(plan.steps).toEqual([])
    expect(plan.note).toContain('no space old')
    expect(plan.note).toContain('unknown')
  })

  test('a place of a space alone: that space on the kehikko open, lit only when the module is on it — never another kehikko (#561)', () => {
    const checklist = { module: 'kehikot.checklist', name: 'Checklist', place: { epic: 'tables' } }
    const plan = planGo(checklist, here(), target())
    expect(plan.steps).toEqual([{ kind: 'epic', epic: 'tables', parts: [] }])
    expect(plan.note).toBe('Checklist is not on Design, so nothing is lit.')
    expect(planGo(claude({ epic: 'tables' }), here(), target()).steps).toEqual([
      { kind: 'epic', epic: 'tables', parts: [] },
      { kind: 'highlight', module: 'kehikot.claude' },
    ])
  })

  test('no place: its place is unknown — nothing moves, nothing is lit or opened, wherever the module is (#561)', () => {
    const plan = planGo(claude(), here({ kehikko: 'k-reviews', epic: 'tables' }), target())
    expect(plan.steps).toEqual([])
    expect(plan.note).toBe('Claude did not say which space this is in, so its place is unknown and nothing was opened.')
    expect(planGo(claude(), here(), target()).steps).toEqual([])
    /* Another project's item with no place does not even switch project. */
    expect(planGo(claude(), here({ project: 5 }), target({ epics: null })).steps).toEqual([])
    /* A kehikko alone is no space either. */
    expect(planGo(claude({ kehikko: 'k-design' }), here(), target()).steps).toEqual([])
  })

  test('a space at any depth is gone to by its whole path, the same rule as a top-level one', () => {
    const deep = { module: 'kehikot.claude', name: 'Claude', place: { epic: 'kiosk', parts: ['p1'], space: ['kiosk', 'p1', 'fixes'], kehikko: 'k-design' } }
    expect(planGo(deep, here(), target()).steps).toEqual([
      { kind: 'epic', epic: 'kiosk', parts: ['p1'], space: ['kiosk', 'p1', 'fixes'] },
      { kind: 'highlight', module: 'kehikot.claude' },
    ])
    /* Already standing in it: only the container is lit. */
    expect(planGo(deep, here({ parts: ['p1'], space: ['kiosk', 'p1', 'fixes'] }), target()).steps).toEqual([{ kind: 'highlight', module: 'kehikot.claude' }])
    /* A top-level space said as a path is the same as its epic. */
    const top = { module: 'kehikot.claude', name: 'Claude', place: { epic: 'tables', space: ['tables'], kehikko: 'k-design' } }
    expect(planGo(top, here(), target()).steps[0]).toEqual({ kind: 'epic', epic: 'tables', parts: [], space: ['tables'] })
  })

  test('a space moved since it was said is gone to where it is now — the rule the server checked it by; one gone is said', () => {
    const tree = [
      { id: 'kiosk', name: 'Kiosk', children: [{ id: 'p1', name: 'P1', children: [] }] },
      { id: 'tables', name: 'Tables', children: [{ id: 'fixes', name: 'Fixes', children: [] }] },
    ]
    /* `fixes` was under kiosk/p1 when the module said it; it is under tables now. */
    const moved = { module: 'kehikot.claude', name: 'Claude', place: { epic: 'kiosk', parts: ['p1'], space: ['kiosk', 'p1', 'fixes'], kehikko: 'k-design' } }
    expect(planGo(moved, here(), target({ tree })).steps[0]).toEqual({ kind: 'epic', epic: 'tables', parts: ['fixes'], space: ['tables', 'fixes'] })
    const gone = { module: 'kehikot.claude', name: 'Claude', place: { epic: 'kiosk', parts: ['p1'], space: ['kiosk', 'p1', 'nowhere'], kehikko: 'k-design' } }
    const plan = planGo(gone, here(), target({ tree }))
    expect(plan.steps).toEqual([])
    expect(plan.note).toContain('unknown')
  })

  test('a space moved up from a part, with no epic record of its own, is gone to by the tree, however its place says it', () => {
    /* `hippos-3d` was a part of kiosk, moved up to the top: no epic names it, and it holds kiosk's part hippos-3d. */
    const tree = [
      { id: 'kiosk', name: 'Kiosk', children: [] },
      { id: 'tables', name: 'Tables', children: [] },
      { id: 'hippos-3d', name: 'Hippos 3D', held: { epic: 'kiosk', part: 'hippos-3d' }, children: [{ id: 'furniture', name: 'Furniture', children: [] }] },
    ]
    const step = { kind: 'epic' as const, epic: 'hippos-3d', parts: [] as string[], space: ['hippos-3d'] }
    /* As a conversation in it records its place: its own id, and its path. */
    expect(planGo(claude({ epic: 'hippos-3d', space: ['hippos-3d'], kehikko: 'k-design' }), here(), target({ tree })).steps).toEqual([step, { kind: 'highlight', module: 'kehikot.claude' }])
    /* By its id alone. */
    expect(planGo(claude({ epic: 'hippos-3d', kehikko: 'k-design' }), here(), target({ tree })).steps[0]).toEqual(step)
    /* As an older module standing in it is told it: the epic and part it holds. */
    expect(planGo(claude({ epic: 'kiosk', parts: ['hippos-3d'], kehikko: 'k-design' }), here(), target({ tree })).steps[0]).toEqual(step)
    /* A child of it. */
    expect(planGo(claude({ epic: 'hippos-3d', parts: ['furniture'], kehikko: 'k-design' }), here(), target({ tree })).steps[0]).toEqual({ kind: 'epic', epic: 'hippos-3d', parts: ['furniture'], space: ['hippos-3d', 'furniture'] })
    /* One the tree does not have is gone. */
    expect(planGo(claude({ epic: 'nowhere', kehikko: 'k-design' }), here(), target({ tree })).note).toBe('This project has no space nowhere any more, so the place of Claude’s item is unknown and nothing was opened.')
  })

  test('Root is a space like any other: Go to it stands in Root, on the kehikko named or open (protocol 2.142.0)', () => {
    const root = { module: 'kehikot.claude', name: 'Claude', place: { space: [] as string[], kehikko: 'k-design' } }
    expect(planGo(root, here(), target())).toEqual({
      steps: [
        { kind: 'epic', epic: null, parts: [], space: [] },
        { kind: 'highlight', module: 'kehikot.claude' },
      ],
      note: null,
    })
    /* Already in Root: only the container is lit. */
    expect(planGo(root, here({ epic: null, scope: 'project' }), target()).steps).toEqual([{ kind: 'highlight', module: 'kehikot.claude' }])
    /* Root with no kehikko: the open one, as any space. */
    expect(planGo({ ...root, place: { space: [] } }, here({ kehikko: 'k-reviews' }), target()).note).toBe('Claude is not on Reviews, so nothing is lit.')
  })
})
