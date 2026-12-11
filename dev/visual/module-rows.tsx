import '@/index.css'

import { createRoot } from 'react-dom/client'

import { notesAnswer } from './moduleUpdatesStandIn.tsx'
import { StandInRows } from './moduleRowsStandIn.tsx'

/*
 * The module list ("Kehikko modules") with a row that has an update and a row just updated, drawn alone for the
 * screenshot workflow (`dev/visual/module-rows.shots.mjs`, `.github/workflows/visual.yml`): `&theme=light`, else dark.
 */

window.fetch = (async (url: string) => {
  const at = String(url)
  if (!at.startsWith('/host/release-notes')) return new Response('{}', { headers: { 'content-type': 'application/json' } })
  return notesAnswer(at)
}) as typeof fetch

createRoot(document.getElementById('root')!).render(
  <div className="bg-background text-foreground min-h-screen w-full min-w-0 p-1" data-shot-page>
    <StandInRows />
  </div>,
)
