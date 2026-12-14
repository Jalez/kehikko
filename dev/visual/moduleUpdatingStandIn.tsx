import type { ReactNode } from 'react'

import { ModuleList } from '@/canvas/Modules.tsx'
import { UpdatesContext, type UpdatesEngine } from '@/canvas/Updates.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import type { JobSaid } from '@/host/jobSteps.ts'
import type { Presence, RegistryView } from '@/host/registry.ts'
import { checkout, offered, useStandInEngine } from './moduleUpdatesStandIn.tsx'

/*
 * The module list ("Kehikko modules") while a module updates: its row open, so the whole update row is drawn
 * under its name (`ModuleUpdateDetail`), and its job half way through (installing its dependencies). One
 * running job is one bar — the row's (`ModuleRow`'s progress) — never a second from the update row under it.
 * What the DOM test (`test/one-update-bar-dom.test.tsx`) and the screenshot page (`dev/visual/module-updating.tsx`)
 * both draw. `/host/steps` answers `stepsAnswer()`.
 */

export const UPDATING = 'kehikot.example'
const AT = 'http://127.0.0.1:7870'

/** The job as the host's steps say it: installing what changed, 12 s into it. */
export const RUNNING: JobSaid = {
  id: UPDATING,
  name: 'Example',
  kind: 'update',
  step: 'installing',
  detail: null,
  fraction: null,
  stepMs: 12_400,
  totalMs: 21_000,
  steps: [],
  stalled: false,
  cancellable: true,
}

/** `/host/steps`, as the host answers it mid-update. */
export function stepsAnswer(): Response {
  return new Response(JSON.stringify({ jobs: { [UPDATING]: RUNNING }, active: false }), { headers: { 'content-type': 'application/json' } })
}

function registry(lifecycle: Presence['lifecycle'] | null): RegistryView {
  return {
    presences: [
      {
        id: UPDATING,
        name: 'Example',
        at: AT,
        condition: lifecycle ? 'silent' : 'ready',
        reached: !lifecycle,
        line: lifecycle ? 'Example is being updated.' : 'Example answers.',
        ...(lifecycle ? { lifecycle } : {}),
      } as Presence,
      { id: 'kehikot.paper', name: 'Paper', at: AT, condition: 'ready', reached: true, line: 'Paper answers.' } as Presence,
    ],
    sweep: { dir: '/x', rejected: [] },
  } as unknown as RegistryView
}

/**
 * The list mid-update. `lifecycle`: what the host says of the module — `updating` while it is down for it,
 * null before it went down (fetching, installing beside the running one).
 */
export function StandInUpdating({ lifecycle = 'updating' }: { lifecycle?: Presence['lifecycle'] | null }): ReactNode {
  const one = checkout(offered('v1.63.11', ['v1.63.12']))
  const base = useStandInEngine({ attention: [one], ready: [], outcomes: {} })
  const engine = { ...base, updating: { kind: 'updating', ids: [UPDATING], running: { [UPDATING]: 'updating' }, finished: 0 }, mine: (id: string) => id === UPDATING, steps: { [UPDATING]: RUNNING } } as UpdatesEngine
  return (
    <TooltipProvider>
      <UpdatesContext.Provider value={engine}>
        <ModuleList registry={registry(lifecycle)} onCanvas={new Set([UPDATING])} onPlace={() => {}} onUnplace={() => {}} />
      </UpdatesContext.Provider>
    </TooltipProvider>
  )
}
