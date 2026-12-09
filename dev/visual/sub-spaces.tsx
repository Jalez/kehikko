import '@/index.css'

import { createRoot } from 'react-dom/client'

import { SubSpaces } from '@/canvas/SubSpaces.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import type { ParentLine, ParentsView } from '@/shared/orchestrator.ts'

/*
 * The space header's sub-spaces control in each of its four states, drawn alone for the screenshot workflow
 * (`dev/visual/sub-spaces.shots.mjs`, `.github/workflows/visual.yml`): `?state=plan|organize|start|stop`, and
 * `&theme=light` for the light theme. The row stands in for the window's bar around the control — the bar's height,
 * its border and its breadcrumb before it — with the real control, the real theme and the real menus. Nothing is
 * fetched: the view is given and a press answers nothing.
 */

const state = new URLSearchParams(location.search).get('state') ?? 'plan'

const line: ParentLine = {
  id: 7,
  ids: ['auth'],
  names: ['Auth'],
  shape: 'chain',
  off: true,
  stoppedAt: null,
  live: [{ module: 'stand.one', name: 'One', session: 'c-auth' }],
  conversation: { module: 'stand.one', name: 'One', session: 'c-auth' },
  atWork: 0,
  queued: 0,
  watches: [],
}

const parents: Record<string, ParentLine[]> = {
  plan: [],
  organize: [{ ...line, shape: 'loose' }],
  start: [line],
  stop: [{ ...line, off: false, atWork: 2 }],
}

const view: ParentsView = { settings: { atWork: 3, startsAnHour: 8, depth: 2, answersForMe: false }, never: false, parents: parents[state] ?? [] }
const never = new Promise<never>(() => {})
const door = { start: () => never, stop: () => never, ask: () => never }

createRoot(document.getElementById('root')!).render(
  <TooltipProvider>
    <div className="bg-background text-foreground flex h-9 w-full min-w-0 items-center gap-1 border-b px-2" data-shot-bar>
      <span className="text-muted-foreground min-w-0 truncate text-xs">Thesis › Auth</span>
      <SubSpaces project={1} space={['auth']} name="Auth" view={view} onView={() => {}} door={door} />
      <span className="flex-1" />
    </div>
  </TooltipProvider>,
)
