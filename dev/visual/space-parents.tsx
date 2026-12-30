import '@/index.css'

import { createRoot } from 'react-dom/client'
import type { SpaceNode } from 'kehikot-module-protocol'

import { SpacePicker } from '@/canvas/SpacePicker.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'

/*
 * The space picker with a space under two parents (#675), drawn alone for the screenshot workflow
 * (`dev/visual/space-parents.shots.mjs`, `.github/workflows/visual.yml`): Web › Sign in is also listed under Mobile.
 * `&theme=light` for the light theme. The host is a stand-in: nothing is saved, and every edit is taken.
 */

const TREE: SpaceNode[] = [
  {
    id: 'web',
    name: 'Web',
    children: [
      { id: 'signin', name: 'Sign in', alsoUnder: ['mobile'], children: [] },
      { id: 'checkout', name: 'Checkout', children: [] },
    ],
  },
  { id: 'mobile', name: 'Mobile', children: [{ id: 'push', name: 'Push notifications', children: [] }] },
  { id: 'billing', name: 'Billing', children: [] },
]

window.fetch = (async () => new Response(JSON.stringify({ ok: false }), { headers: { 'content-type': 'application/json' } })) as typeof fetch

function record(action: string, ids: string[]) {
  document.body.dataset.actions = (document.body.dataset.actions ?? '') + JSON.stringify([action, ...ids])
}

createRoot(document.getElementById('root')!).render(
  <div className="bg-background text-foreground min-h-screen w-full min-w-0 p-3" data-shot-page>
    <TooltipProvider>
      <SpacePicker
        tree={TREE}
        here={null}
        all={false}
        project={{ id: 1, name: 'Shop' }}
        onPick={(ids) => record('pick', ids)}
        onPickAll={() => record('pick', [])}
        onSpaceSettings={(ids) => record('settings', ids)}
        onEdit={async () => ({ outcome: 'changed', why: '', path: null })}
        defaultOpen
        activity={[]}
      />
    </TooltipProvider>
  </div>,
)
