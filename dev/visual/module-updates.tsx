import '@/index.css'

import { createRoot } from 'react-dom/client'

import { level, notesAnswer, offered, RESTARTED, StandInList } from './moduleUpdatesStandIn.tsx'

/*
 * A module's update in the module list ("Kehikko modules"), drawn alone for the screenshot workflow
 * (`dev/visual/module-updates.shots.mjs`, `.github/workflows/visual.yml`): `?state=…`, and `&theme=light`.
 *
 *  - `offer`: a module 1.63.11 → 1.63.12, its one-line gist and "What's new", inside its row.
 *  - `several`: three releases in between.
 *  - `reading`: the notes not read yet — "Reading what's new…".
 *  - `failed`: the notes could not be read, and why.
 *  - `updated`: just updated — the green border and the "What's new" badge, nothing under the name.
 *  - `long`: a release whose headline is a long sentence — the gist wraps, whole.
 *  - `notes`: the same release's What's new, open (the shots press it): headlines, the long detail opened.
 */

const state = new URLSearchParams(location.search).get('state') ?? 'offer'
window.fetch = (async (url: string) => {
  const at = String(url)
  if (!at.startsWith('/host/release-notes')) return new Response('{}', { headers: { 'content-type': 'application/json' } })
  if (state === 'reading') return new Promise<Response>(() => {})
  if (state === 'failed') return new Response(JSON.stringify({ error: 'GitHub could not be reached' }), { status: 502, headers: { 'content-type': 'application/json' } })
  return notesAnswer(at)
}) as typeof fetch

const RELEASES: Record<string, () => ReturnType<typeof level>> = {
  updated: () => level('v1.63.12'),
  several: () => offered('v1.63.11', ['v1.63.14', 'v1.63.13', 'v1.63.12']),
  long: () => offered('v1.63.11', ['v1.63.20']),
  notes: () => offered('v1.63.11', ['v1.63.20']),
}
const release = (RELEASES[state] ?? (() => offered('v1.63.11', ['v1.63.12'])))()

createRoot(document.getElementById('root')!).render(
  <div className="bg-background text-foreground min-h-screen w-full min-w-0 p-1" data-shot-page>
    <StandInList release={release} {...(state === 'updated' ? { outcome: RESTARTED } : {})} />
  </div>,
)
