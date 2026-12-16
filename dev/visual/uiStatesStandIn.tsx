import { createRef, type ReactNode } from 'react'
import { headerItemsSchema, type HeaderItem } from 'kehikot-module-protocol'

import { BarMore } from '@/canvas/BarFold.tsx'
import { HeaderMenus } from '@/canvas/HeaderMenus.tsx'
import { barTrailFor } from '@/host/barFold.ts'
import { ModuleList } from '@/canvas/Modules.tsx'
import { UpdatesContext, type UpdatesEngine } from '@/canvas/Updates.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import { setStepsForTest, type JobSaid } from '@/host/jobSteps.ts'
import type { Presence, RegistryView } from '@/host/registry.ts'
import type { MenuMode } from '@/host/headerOffer.ts'
import { checkout, offered, useStandInEngine } from './moduleUpdatesStandIn.tsx'

/*
 * The UI state matrix: every component with a lifecycle, drawn in every state at once, so the UI
 * invariants (`test/ui/invariants.js`, `docs/ui-rules.md`) are checked in each. What the happy-dom test
 * (`test/ui/state-matrix.test.tsx`) and the browser page (`dev/visual/ui-states.tsx`, at 380, 280 and 200
 * pixels, `dev/visual/ui-states.shots.mjs`) both draw.
 *
 *  - Module rows (the module list, "Kehikko modules"): asleep, starting, installing, updating (its update
 *    running, step by step), a failed update, restarting.
 *  - Update rows: offered, updating, failed.
 *  - A module's header menus in words, in icons and folded into one "⋯".
 *  - The window bar's trailing controls folded into one "⋯" beside the Inbox, as a window under 480 pixels
 *    draws them (`host/barFold.ts`, gh#847).
 *
 * A state added to a component is a row added here.
 */

const AT = 'http://127.0.0.1:7870'

export const ROWS = {
  asleep: 'kehikot.asleep',
  starting: 'kehikot.starting',
  installing: 'kehikot.installing',
  updating: 'kehikot.updating',
  failed: 'kehikot.failed',
  restarting: 'kehikot.restarting',
  offered: 'kehikot.offered',
} as const

const NAMES: Record<keyof typeof ROWS, string> = {
  asleep: 'Asleep',
  starting: 'Starting',
  installing: 'Installing',
  updating: 'Updating',
  failed: 'Failed update',
  restarting: 'Restarting',
  offered: 'Offered',
}

function presence(id: string, name: string, over: Partial<Presence> = {}): Presence {
  return {
    id,
    name,
    at: AT,
    condition: 'ready',
    reached: true,
    line: `${name} answers.`,
    summary: `${name}, a module in one of its states.`,
    module: {
      id,
      name,
      version: '1.0.0',
      summary: `${name}, a module in one of its states.`,
      entry: '/',
      icon: null,
      health: null,
      mcp: null,
      modes: [{ id: 'one', label: 'One', scope: 'epic' }],
      extensions: { emits: [], consumes: [] },
      reacts: ['parts'],
      declares: { protocol: '>=2', uses: [], storage: false },
    },
    ...over,
  } as Presence
}

const quiet = (id: string, name: string, lifecycle: Presence['lifecycle']) =>
  presence(id, name, { condition: 'silent', reached: false, lifecycle, line: `${name} is ${lifecycle}.` })

export const registry = {
  presences: [
    quiet(ROWS.asleep, NAMES.asleep, 'asleep'),
    quiet(ROWS.starting, NAMES.starting, 'starting'),
    quiet(ROWS.installing, NAMES.installing, 'installing'),
    quiet(ROWS.updating, NAMES.updating, 'updating'),
    quiet(ROWS.failed, NAMES.failed, 'updating'),
    quiet(ROWS.restarting, NAMES.restarting, 'restarting'),
    presence(ROWS.offered, NAMES.offered),
  ],
  sweep: { dir: '/x', rejected: [] },
} as unknown as RegistryView

const job = (id: string, name: string, kind: JobSaid['kind'], over: Partial<JobSaid> = {}): JobSaid => ({
  id,
  name,
  kind,
  step: 'installing',
  detail: null,
  fraction: null,
  stepMs: 4_000,
  totalMs: 12_000,
  steps: [{ step: 'fetching', ms: 1_000 }],
  stalled: false,
  cancellable: true,
  ...over,
})

/** The install and update jobs the host is running, as `/host/steps` would say them. */
export const JOBS: Record<string, JobSaid> = {
  [ROWS.installing]: job(ROWS.installing, NAMES.installing, 'install'),
  [ROWS.updating]: job(ROWS.updating, NAMES.updating, 'update', { step: 'building' }),
  [ROWS.failed]: job(ROWS.failed, NAMES.failed, 'update', { step: 'failed', failed: { step: 'installing', why: 'bun install exited with 1: a lockfile out of date.' } }),
}

/** Put the jobs in the store, before the list is drawn. */
export function standInJobs(): void {
  setStepsForTest(JOBS, true)
}

const sections = Array.from({ length: 6 }, (_, n) => ({ id: `s${n}`, label: `Section ${n}` }))
export const HEADER: HeaderItem[] = headerItemsSchema.parse([
  { kind: 'switch', id: 'pane', label: 'Pane', icon: 'columns-2', value: 'source', options: [{ id: 'source', label: 'Source' }, { id: 'pdf', label: 'PDF' }] },
  { kind: 'toggle', id: 'wrap', label: 'Wrap long lines', checked: false, group: 'Editor' },
  { kind: 'go', id: 'section', label: 'Sections', options: sections },
  { kind: 'run', id: 'compile', label: 'Compile', icon: 'play', result: '1.2 s · p. 3/12' },
  { kind: 'run', id: 'export', label: 'Export PDF', disabled: 'Compile the paper first.' },
])

export const MODES: readonly MenuMode[] = ['words', 'icons', 'merged']

function useMatrixEngine(): UpdatesEngine {
  const updating = checkout(offered('v1.4.0', ['v1.5.0']), ROWS.updating, NAMES.updating)
  const failed = checkout(offered('v1.4.0', ['v1.5.0']), ROWS.failed, NAMES.failed)
  const ready = checkout(offered('v2.0.0', ['v2.1.0']), ROWS.offered, NAMES.offered)
  const base = useStandInEngine({ attention: [updating, failed, ready], ready: [ready], outcomes: {} })
  return {
    ...base,
    updating: { ids: [ROWS.updating, ROWS.failed], running: { [ROWS.updating]: 'installing', [ROWS.failed]: 'updating' }, finished: 0 },
    mine: (id: string) => id === ROWS.updating || id === ROWS.failed,
    steps: { [ROWS.updating]: JOBS[ROWS.updating]!, [ROWS.failed]: JOBS[ROWS.failed]! },
  } as unknown as UpdatesEngine
}

/** Every state, top to bottom. `openAll` opens every row of the list, so what an open row holds is drawn too. */
export function StateMatrix({ openAll = true }: { openAll?: boolean }): ReactNode {
  const engine = useMatrixEngine()
  return (
    <TooltipProvider>
      <section data-matrix="module-rows" aria-label="Module rows in every state">
        <UpdatesContext.Provider value={engine}>
          <ModuleList registry={registry} onCanvas={new Set([ROWS.offered])} onPlace={() => {}} onUnplace={() => {}} onIntro={() => {}} {...(openAll ? { openAtFirst: 'all' as const } : {})} />
        </UpdatesContext.Provider>
      </section>
      {MODES.map((mode) => (
        <section key={mode} data-matrix={`header-${mode}`} aria-label={`Header menus, ${mode}`}>
          <header className="flex h-8 min-w-0 items-center gap-1 border-b px-2" data-matrix-header={mode}>
            <span className="min-w-0 flex-1 truncate text-xs font-medium">Paper</span>
            <HeaderMenus
              items={HEADER}
              name="Paper"
              onPress={async () => ({ ok: true, why: '' })}
              onKeyboard={() => document.querySelector<HTMLElement>(`[data-matrix-page="${mode}"]`)?.focus()}
              mode={mode}
              pinned={mode === 'words'}
            />
          </header>
          {/* The module's page, which a press hands the keyboard to (`focusAfter`), as the container's frame would take it. */}
          <div tabIndex={-1} className="h-6" data-matrix-page={mode} aria-label="Paper’s page" role="region" />
        </section>
      ))}
      <section data-matrix="bar-folded" aria-label="The bar, folded">
        <header className="flex h-8 min-w-0 items-center gap-0.5 px-1" data-matrix-bar="folded">
          <span className="min-w-0 flex-1 truncate text-xs">project › space</span>
          <UpdatesContext.Provider value={engine}>
            <BarMore
              folded={barTrailFor(320).folded}
              returnTo={createRef<HTMLButtonElement>()}
              tools={{ kind: 'untold' }}
              onTools={() => {}}
              modules={{ label: 'Kehikko modules — 1 needs you: Failed update', needing: 1 }}
              kehikko={null}
              space={null}
            />
          </UpdatesContext.Provider>
        </header>
      </section>
    </TooltipProvider>
  )
}
