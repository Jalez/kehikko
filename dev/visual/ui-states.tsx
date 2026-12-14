import '@/index.css'

import { createRoot } from 'react-dom/client'

import { standInJobs, StateMatrix } from './uiStatesStandIn.tsx'

/*
 * The UI state matrix (`uiStatesStandIn.tsx`) drawn alone, for `dev/visual/ui-states.shots.mjs`, where the UI
 * invariants are checked on it in real browsers: `&theme=light`, else dark. Nothing is fetched.
 */

window.fetch = (async () => new Response('{}', { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
standInJobs()

createRoot(document.getElementById('root')!).render(
  <div className="bg-background text-foreground min-h-screen w-full min-w-0 p-1" data-shot-page>
    <StateMatrix />
  </div>,
)
