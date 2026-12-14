import type { ReactNode } from 'react'

import { ModuleList } from '@/canvas/Modules.tsx'
import { UpdatesContext } from '@/canvas/Updates.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import type { Presence, RegistryView } from '@/host/registry.ts'
import { checkout, level, offered, RESTARTED, useStandInEngine } from './moduleUpdatesStandIn.tsx'

/*
 * The module list ("Kehikko modules") with three rows side by side, from a stand-in update engine: a module with
 * an update offered (the Update button, and the row's blue border), one just updated (its green border, and its "What's new" badge first
 * before Deprecated, on the name's line where it fits; no scope chip) and one with neither. What the DOM test
 * (`test/module-row-update-dom.test.tsx`) and the screenshot page (`dev/visual/module-rows.tsx`) both draw.
 */

export const OFFERED = 'kehikot.example'
export const UPDATED = 'kehikot.release-notes'
export const PLAIN = 'kehikot.paper'

const AT = 'http://127.0.0.1:7870'

function presence(id: string, name: string, over: Partial<Presence> = {}): Presence {
  return {
    id,
    name,
    at: AT,
    condition: 'ready',
    reached: true,
    line: `${name} answers.`,
    summary: `${name}, for the screenshots.`,
    module: {
      id,
      name,
      version: '1.0.0',
      summary: `${name}, for the screenshots.`,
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

const registry = {
  presences: [
    presence(OFFERED, 'Example'),
    presence(UPDATED, 'Release notes', { retired: { says: 'Its job is done by Example now.' } }),
    presence(PLAIN, 'Paper'),
  ],
  sweep: { dir: '/x', rejected: [] },
} as unknown as RegistryView

/** The three rows: Example offered 1.63.11 → 1.63.12 and on this kehikko, Release notes just updated, Paper as it was. */
export function StandInRows(): ReactNode {
  const one = checkout(offered('v1.63.11', ['v1.63.12']), OFFERED, 'Example')
  const two = checkout(level('v1.63.12'), UPDATED, 'Release notes')
  const engine = useStandInEngine({ attention: [one, two], ready: [one], outcomes: { [UPDATED]: RESTARTED } })
  return (
    <TooltipProvider>
      <UpdatesContext.Provider value={engine}>
        <ModuleList registry={registry} onCanvas={new Set([OFFERED])} onPlace={() => {}} onUnplace={() => {}} onIntro={() => {}} />
      </UpdatesContext.Provider>
    </TooltipProvider>
  )
}
