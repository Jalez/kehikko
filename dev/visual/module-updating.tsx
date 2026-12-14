import '@/index.css'

import { createRoot } from 'react-dom/client'

import { notesAnswer } from './moduleUpdatesStandIn.tsx'
import { stepsAnswer, StandInUpdating } from './moduleUpdatingStandIn.tsx'

/*
 * The module list ("Kehikko modules") with a module half way through its update, drawn alone for the
 * screenshot workflow (`dev/visual/module-updating.shots.mjs`): `&theme=light`, else dark.
 */

window.fetch = (async (url: string) => {
  if (String(url).startsWith('/host/steps')) return stepsAnswer()
  if (String(url).startsWith('/host/release-notes')) return notesAnswer(String(url))
  return new Response('{}', { headers: { 'content-type': 'application/json' } })
}) as typeof fetch

createRoot(document.getElementById('root')!).render(
  <div className="bg-background text-foreground min-h-screen w-full min-w-0 p-1" data-shot-page>
    <StandInUpdating />
  </div>,
)
