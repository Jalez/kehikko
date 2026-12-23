import '@/index.css'

import { useState } from 'react'
import { createRoot } from 'react-dom/client'

import { SubSpaces } from '@/canvas/SubSpaces.tsx'
import { WhoHandsOut } from '@/canvas/WhoHandsOut.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import type { DelegateAsks } from '@/shared/delegating.ts'
import type { ParentLine, ParentsView } from '@/shared/orchestrator.ts'
import { PLANNING_WORDS } from '@/shared/planning.ts'

/*
 * The space header's sub-spaces control in each of its states, drawn alone for the screenshot workflow
 * (`dev/visual/sub-spaces.shots.mjs`, `.github/workflows/visual.yml`): `?state=plan|organize|start|stop|planning`, or
 * `which|left|take-over` for the question who hands out the work beside it (`WhoHandsOut.tsx`), and
 * `&theme=light` for the light theme. `planning` is a Plan sub-spaces request in hand ("Planning sub-spaces…" and its
 * Cancel); its Cancel answers as the server does when the request was taken back unread, and the control is Plan
 * sub-spaces again. The row stands in for the window's bar around the control — the bar's height, its border and its
 * breadcrumb before it — with the real control, the real theme and the real menus. Nothing is fetched: the view is
 * given and every other press answers nothing.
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
  planning: [],
}

const chat = (agent: string, session: string, title: string, hoursAgo: number) => ({ module: `stand.${agent}`, session, agent, title, at: Date.now() - hoursAgo * 3_600_000 })
const waiting = {
  from: { module: 'stand.One', session: 'c-1' },
  agent: 'One',
  queued: [{ id: 1, title: 'Fix the sign-in redirect' }, { id: 2, title: 'Write the migration guide for existing accounts' }],
  watches: [{ id: 'w-1', about: 'Auth › Login, when done' }],
}
const asks: Record<string, DelegateAsks> = {
  which: { which: { agent: 'One', role: 'primary', owner: waiting.from, waiting, chats: [chat('One', 'c-1', 'Fix the login page', 2), chat('One', 'c-2', 'Plan the release and everything that has to happen before it', 30)] } },
  left: { left: { to: chat('Two', 'c-3', 'Sort out sign-in', 1), waiting, returns: true } },
  'take-over': { takeOver: { out: 'One', kehikko: { id: 1, name: 'Build' }, agents: [{ module: 'stand.Two', name: 'Two' }, { module: 'stand.Three', name: 'Three' }] } },
}

const settings = { atWork: 3, startsAnHour: 8, depth: 2, answersForMe: false }
const first: ParentsView = {
  settings,
  never: false,
  parents: parents[state] ?? [{ ...line, off: false, asks: asks[state] }],
  ...(state === 'planning' ? { planning: [{ space: ['auth'], kind: 'plan' as const, at: 0 }] } : {}),
}
const never = new Promise<never>(() => {})
const door = {
  start: () => never,
  stop: () => never,
  ask: () => never,
  cancel: async () => ({ ok: true as const, view: { settings, never: false, parents: [], planning: [] }, said: PLANNING_WORDS.withdrawn('Auth') }),
}

/* Every press is taken, and nothing is left to ask: the line that says what it came to stands alone. */
const who = {
  choose: async () => ({ ok: true as const, view: { settings, never: false, parents: [{ ...line, off: false }] } }),
  secondary: async () => {},
}

function Bar() {
  const [view, setView] = useState(first)
  return (
    <div className="bg-background text-foreground flex h-9 w-full min-w-0 items-center gap-1 border-b px-2" data-shot-bar>
      <span className="text-muted-foreground min-w-0 truncate text-xs">Thesis › Auth</span>
      <SubSpaces project={1} space={['auth']} name="Auth" view={view} onView={setView} door={door} />
      <WhoHandsOut project={1} space={['auth']} name="Auth" asks={view.parents[0]?.asks} onView={setView} door={who} />
      <span className="flex-1" />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <TooltipProvider>
    <Bar />
  </TooltipProvider>,
)
