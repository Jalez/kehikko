import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SpaceNode } from 'kehikot-module-protocol'

import { SpacePicker } from '../src/canvas/SpacePicker.tsx'
import { TooltipProvider } from '../src/components/ui/tooltip.tsx'
import { crumbsTo, deepestOf, focusIn, foundRows, keyOf, levelKey, levelRows, spaceHere, typeAhead } from '../src/shared/spaces.ts'

/**
 * The space picker: a breadcrumb in the bar, and in its list one space at a time — the root space (the
 * project) or any space under it — showing its children the same way at every depth, a breadcrumb from the
 * project down to the space shown, one keyboard for every depth, and a filter that searches every depth.
 */

const TREE: SpaceNode[] = [
  {
    id: 'auth',
    name: 'Auth',
    children: [
      { id: 'login', name: 'Login', children: [{ id: 'errors', name: 'Errors', children: [{ id: 'copy', name: 'Copy', children: [] }] }] },
      { id: 'signup', name: 'Sign-up', children: [] },
    ],
  },
  { id: 'billing', name: 'Billing', children: [{ id: 'invoices', name: 'Invoices', children: [] }] },
  { id: 'search', name: 'Search', children: [] },
]

const shown = (rows: ReturnType<typeof levelRows>) => rows.map((row) => keyOf(row.ids))

describe('one space at a time, the same at every depth', () => {
  test('the root space lists the top-level spaces; any space lists its children, by the same rule', () => {
    const top = levelRows(TREE, [])
    expect(shown(top)).toEqual(['auth', 'billing', 'search'])
    expect(top.map((row) => row.children)).toEqual([2, 1, 0])
    expect(shown(levelRows(TREE, ['auth']))).toEqual(['auth/login', 'auth/signup'])
    expect(shown(levelRows(TREE, ['auth', 'login', 'errors']))).toEqual(['auth/login/errors/copy'])
    expect(levelRows(TREE, ['search'])).toEqual([])
    expect(levelRows(TREE, ['nowhere'])).toEqual([])
  })

  test('the breadcrumb starts at the root space, named as the project, and goes down to the space shown', () => {
    expect(crumbsTo('Thesis', TREE, [])).toEqual([{ ids: [], name: 'Thesis' }])
    expect(crumbsTo('Thesis', TREE, ['auth', 'login', 'errors'])).toEqual([
      { ids: [], name: 'Thesis' },
      { ids: ['auth'], name: 'Auth' },
      { ids: ['auth', 'login'], name: 'Login' },
      { ids: ['auth', 'login', 'errors'], name: 'Errors' },
    ])
    /* Renaming the project renames the root: it is the project's name and nothing stored apart. */
    expect(crumbsTo('Renamed', TREE, ['auth'])[0]!.name).toBe('Renamed')
  })

  test('a space that went away while shown: the list stays at the deepest space above it still there', () => {
    expect(deepestOf(TREE, ['auth', 'login', 'gone', 'deeper'])).toEqual(['auth', 'login'])
    expect(deepestOf(TREE, ['gone'])).toEqual([])
  })

  test('keyboard, the same at every depth: down and up move, right goes in, left goes up (not from the root), Enter picks', () => {
    const top = levelRows(TREE, [])
    expect(levelKey(top, 0, 'ArrowDown', false)).toEqual({ focus: 1 })
    expect(levelKey(top, 0, 'ArrowUp', false)).toEqual({ focus: 0 })
    expect(levelKey(top, 0, 'ArrowRight', false)).toEqual({ into: ['auth'] })
    /* A space with nothing in it is gone into too: its list says so and offers +. The space shown is not. */
    expect(levelKey(top, 2, 'ArrowRight', false)).toEqual({ into: ['search'] })
    expect(levelKey([{ ids: [], name: 'Thesis', children: 0, above: [], head: true }, ...top], 0, 'ArrowRight', false)).toEqual({ focus: 0 })
    expect(levelKey(top, 0, 'ArrowLeft', false)).toBeNull()
    expect(levelKey(top, 0, 'End', false)).toEqual({ focus: 2 })
    expect(levelKey(top, 0, 'x', false)).toBeNull()
    const deep = levelRows(TREE, ['auth', 'login'])
    expect(levelKey(deep, 0, 'ArrowRight', true)).toEqual({ into: ['auth', 'login', 'errors'] })
    expect(levelKey(deep, 0, 'ArrowLeft', true)).toEqual({ up: true })
    expect(levelKey(deep, 0, 'Enter', true)).toEqual({ pick: ['auth', 'login', 'errors'] })
    /* Up still goes up from a space with nothing in it. */
    expect(levelKey([], 0, 'ArrowLeft', true)).toEqual({ up: true })
  })

  test('the focus lands on the space come up out of, else on the row that is or holds the current space, else the first', () => {
    const top = levelRows(TREE, [])
    expect(focusIn(top, ['billing'], ['auth', 'login'])).toBe(1)
    expect(focusIn(top, null, ['auth', 'login'])).toBe(0)
    expect(focusIn(top, null, ['search'])).toBe(2)
    expect(focusIn(top, null, [])).toBe(0)
  })

  test('type-ahead jumps to the next name starting with what was typed', () => {
    const rows = levelRows(TREE, [])
    expect(typeAhead(rows, 0, 's')).toBe(2)
    expect(typeAhead(rows, 2, 'a')).toBe(0)
    expect(typeAhead(rows, 1, 'zz')).toBe(1)
  })

  test('the filter finds at every depth in one list, each with the spaces above it, and is picked from', () => {
    const rows = foundRows(TREE, 'cop')
    expect(shown(rows)).toEqual(['auth/login/errors/copy'])
    expect(rows[0]!.above).toEqual(['Auth', 'Login', 'Errors'])
    expect(levelKey(rows, 0, 'Enter', false)).toEqual({ pick: ['auth', 'login', 'errors', 'copy'] })
    expect(foundRows(TREE, 'nothing like it')).toEqual([])
    expect(foundRows(TREE, '  ')).toEqual([])
  })
})

describe('the breadcrumb', () => {
  test('drawn in the bar, with no epic or part word in it', () => {
    const here = spaceHere(TREE, { epic: 'auth', parts: ['login'], space: { ids: ['auth', 'login', 'errors'], picked: [] } })
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <SpacePicker tree={TREE} here={here} all={false} project={{ id: 1, name: 'Thesis' }} onPick={() => {}} onPickAll={() => {}} onEdit={null} />
      </TooltipProvider>,
    )
    expect(html).toContain('data-tour="space"')
    expect(html).toContain('Auth')
    expect(html).toContain('Errors')
    expect(html).toContain('›')
    expect(html.toLowerCase()).not.toMatch(/\bepic|\bpart\b|\bparts\b/)
  })

  test('the root space — the whole project, or no space picked — is said by the project’s name, never "All spaces"', () => {
    for (const [here, all] of [[null, true], [null, false]] as const) {
      const html = renderToStaticMarkup(
        <TooltipProvider>
          <SpacePicker tree={TREE} here={here} all={all} project={{ id: 1, name: 'Thesis' }} onPick={() => {}} onPickAll={() => {}} onEdit={null} />
        </TooltipProvider>,
      )
      expect(html).toContain('>Thesis<')
      expect(html).not.toContain('All spaces')
    }
  })
})

