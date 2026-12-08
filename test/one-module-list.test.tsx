import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'

import { ModuleList } from '../src/canvas/Modules.tsx'
import { UpdatesContext, type UpdatesEngine } from '../src/canvas/Updates.tsx'
import { TooltipProvider } from '../src/components/ui/tooltip.tsx'
import type { Presence, RegistryView } from '../src/host/registry.ts'

/*
 * One list of modules, as an editor's extensions view: every module, each with its update on its own
 * row (a quiet Update and the version change in words, or the whole update row when there is more to
 * read), and Check now with the last-checked time and Update all at the top — from the one engine the
 * Updates menu reads too (`Updates.tsx`). There is no separate Updates view.
 */

const AT = 'http://127.0.0.1:7870'
const presence = (over: Partial<Presence> & { id: string }): Presence => ({ at: AT, condition: 'ready', reached: true, line: `${over.id} answers.`, ...over })
const registry = { presences: [presence({ id: 'kehikot.paper', name: 'Paper', tags: ['writing'] }), presence({ id: 'kehikot.diff', name: 'Diff', tags: ['code'] }), presence({ id: 'kehikot.notes', name: 'Notes', tags: ['writing'] })], sweep: { dir: '/x', rejected: [] } } as unknown as RegistryView

/** A stand-in engine: Paper has an update ready, Diff's update failed, Notes is up to date. */
function engine(over: Partial<Record<string, unknown>> = {}): UpdatesEngine {
  const checkout = (id: string, name: string, more: Record<string, unknown> = {}) => ({ id, name, dir: `/${id}`, branch: 'main', commit: 'abc1234', dirty: false, upstream: 'origin/main', behind: 2, ahead: 0, incoming: [], fetchFailed: null, blocked: null, ...more })
  const paper = checkout('kehikot.paper', 'Paper')
  const diff = checkout('kehikot.diff', 'Diff')
  return {
    attention: [paper, diff],
    ready: [paper],
    level: [{ id: 'kehikot.notes', name: 'Notes', release: null, branch: 'main', commit: 'abc' }],
    outcomes: { 'kehikot.diff': { kind: 'failed', why: 'It did not start.' } },
    updating: null,
    mine: () => false,
    updateAll: async () => {},
    setAsked: () => {},
    asked: null,
    showLevel: false,
    setShowLevel: () => {},
    pins: {},
    told: {},
    steps: {},
    check: { checked: new Date(), previews: {}, protocol: null, restartable: false },
    retryingIds: [],
    cancel: () => {},
    retry: async () => {},
    armed: null,
    restartAnyway: async () => {},
    restartApp: async () => {},
    showModuleNotes: () => {},
    app: null,
    endsAll: null,
    skipped: [],
    everything: 1,
    unfetchedOnes: [],
    checkAll: () => {},
    now: new Date(),
    phase: { kind: 'idle' },
    notice: null,
    lastFailed: null,
    moduleNotes: { dialog: null },
    ...over,
  } as unknown as UpdatesEngine
}

const draw = (with_: UpdatesEngine | null) =>
  renderToStaticMarkup(
    <TooltipProvider>
      <UpdatesContext.Provider value={with_}>
        <ModuleList registry={registry} onCanvas={new Set()} onPlace={() => {}} onUnplace={() => {}} />
      </UpdatesContext.Provider>
    </TooltipProvider>,
  )

describe('one list of modules', () => {
  test('there is no Updates view: no filter, one list', () => {
    const html = draw(engine())
    expect(html).not.toContain('data-module-filter')
    expect(html).not.toContain('Updates (')
  })

  test('each module’s update is on its own row: a quiet Update and the change in words; more to read is the whole row', () => {
    const html = draw(engine())
    /* Paper's update is only that: one press, and what it changes said under its name. Diff's failed one has more to read. */
    expect(html.match(/data-inline-update="ready"/g)).toHaveLength(1)
    expect(html).toContain('2 new commits on origin/main')
    expect(html.match(/data-inline-update-detail/g)).toHaveLength(1)
    expect(html).toContain('It did not start.')
  })

  test('a release says its version change, and Check now says when it last checked', () => {
    const release = { installed: 'v1.5.0', target: 'v1.6.0', follows: 'release', notes: [], repo: null }
    const paper = { id: 'kehikot.paper', name: 'Paper', dir: '/p', branch: 'main', commit: 'abc', dirty: false, upstream: 'origin/main', behind: 0, ahead: 0, incoming: [], fetchFailed: null, blocked: null, release }
    const html = draw(engine({ attention: [paper], ready: [paper], outcomes: {} }))
    expect(html).toContain('1.5.0 → 1.6.0')
    expect(html).toContain('Check now')
    expect(html).toContain('Last checked')
  })

  test('Update all is there only with more than one update', () => {
    expect(draw(engine())).not.toContain('Update all')
    const more = draw(engine({ everything: 2 }))
    expect(more).toContain('Update all (2)')
    expect(more).toContain('Check now')
  })

  test('nothing to update: one calm sentence with the last check and Check now, and no update on any row', () => {
    const html = draw(engine({ attention: [], ready: [], outcomes: {}, everything: 0 }))
    expect(html).toContain('data-testid="module-updates-calm"')
    expect(html).toContain('Every module is up to date')
    expect(html).toContain('Check now')
    expect(html).not.toContain('data-inline-update')
  })

  test('while one is updating its row says so instead of a button', () => {
    const html = draw(engine({ updating: { kind: 'updating', ids: ['kehikot.paper'], running: { 'kehikot.paper': 'updating' }, finished: 0 }, mine: (id: string) => id === 'kehikot.paper' }))
    expect(html).toContain('data-inline-update="running"')
  })

  test('with no engine (a list drawn on its own) there is no Check now and no update on any row', () => {
    const html = draw(null)
    expect(html).not.toContain('Check now')
    expect(html).not.toContain('data-inline-update')
  })
})
