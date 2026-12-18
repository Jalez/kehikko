import '@/index.css'

import { createRoot } from 'react-dom/client'
import type { SpaceNode } from 'kehikot-module-protocol'

import { PinnedMenu } from '@/canvas/PinnedPlaces.tsx'
import { SpacePicker } from '@/canvas/SpacePicker.tsx'
import type { PinnedView } from '@/canvas/usePinnedPlaces.ts'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import type { PinnedPlace } from '@/shared/pinnedPlaces.ts'

/*
 * A space's own kehikko in its own border, in the space picker and in the pinned places, drawn alone for the screenshot
 * workflow (`dev/visual/own-kehikko.shots.mjs`, `.github/workflows/visual.yml`). `?list=pinned` opens the pinned places
 * instead of the space picker; `&theme=light` for the light theme. The host is a stand-in: nothing is saved.
 *
 * Each space uses a kehikko of its own name; "Web" is the one on screen. The pins: Sign in onto its own kehikko, Web
 * onto another (not its own: no border), and Billing, whose space is gone.
 */

const TREE: SpaceNode[] = [
  {
    id: 'web',
    name: 'Web',
    children: [
      { id: 'signin', name: 'Sign in', children: [] },
      { id: 'checkout', name: 'Checkout', children: [] },
    ],
  },
  { id: 'mobile', name: 'Mobile', children: [] },
]

const KEHIKOT: Record<string, { key: string; name: string }> = {
  '': { key: 'overview', name: 'Overview' },
  web: { key: 'web', name: 'Web' },
  'web/signin': { key: 'signin', name: 'Sign in' },
  'web/checkout': { key: 'checkout', name: 'Checkout' },
  mobile: { key: 'mobile', name: 'Mobile' },
}

const pin = (id: number, ids: string[], kehikko: string, kehikkoName: string, above: string[], name: string, stale: string | null = null): PinnedPlace => ({
  id,
  target: { project: 1, kehikko, epic: ids[0] ?? null, scope: ids.length ? 'epic' : 'project', parts: ids.slice(1, 2) },
  label: `${[...above, name].join(' › ')} · ${kehikkoName}`,
  crumbs: { above, name, kehikko: kehikkoName },
  stale,
  note: null,
  ...(stale ? { instead: null } : {}),
})

const PINS: PinnedPlace[] = [
  pin(1, ['web', 'signin'], 'signin', 'Sign in', ['Shop', 'Web'], 'Sign in'),
  pin(2, ['web'], 'mobile', 'Mobile', ['Shop'], 'Web'),
  pin(3, ['billing'], 'overview', 'Overview', ['Shop'], 'Billing', 'The space Billing is gone.'),
]

const keyOfPin = (one: PinnedPlace) => [one.target.epic, ...one.target.parts].filter(Boolean).join('/')
const VIEW: PinnedView = {
  places: PINS,
  here: null,
  canPin: true,
  onGo: () => {},
  onUnpin: () => {},
  onRepin: () => {},
  onOrder: () => {},
  onToggle: () => {},
  onOpen: () => {},
  spaceKehikko: (one) => KEHIKOT[keyOfPin(one)]?.key ?? null,
  kehikkoHere: 'web',
}

window.fetch = (async () => new Response(JSON.stringify({ ok: false }), { headers: { 'content-type': 'application/json' } })) as typeof fetch

const pinned = new URLSearchParams(location.search).get('list') === 'pinned'

createRoot(document.getElementById('root')!).render(
  <div className="bg-background text-foreground min-h-screen w-full min-w-0 p-3" data-shot-page>
    <TooltipProvider>
      {pinned ? (
        <PinnedMenu view={VIEW} spaces={{ project: 1, tree: TREE, activity: [] }} />
      ) : (
        <SpacePicker
          tree={TREE}
          here={{ id: 'web', path: [{ id: 'web', name: 'Web' }], picked: [] }}
          all={false}
          project={{ id: 1, name: 'Shop' }}
          onPick={() => {}}
          onPickAll={() => {}}
          onEdit={null}
          defaultOpen
          activity={[]}
          kehikkoOf={(key) => (KEHIKOT[key] ? { name: KEHIKOT[key].name, own: true, current: KEHIKOT[key].key === 'web' } : null)}
        />
      )}
    </TooltipProvider>
  </div>,
)
