import '@/index.css'

import { createRoot } from 'react-dom/client'

import { SettingsDialog } from '@/canvas/Settings.tsx'
import { SUB_SPACE_RUNS_TARGETS } from '@/shared/agentSettings.ts'

/*
 * Project settings › Sub-space runs (#700), the limits on what spaces start in their sub-spaces on a page of their
 * own, drawn alone for the screenshot workflow (`dev/visual/subspace-runs.shots.mjs`, `.github/workflows/visual.yml`):
 * `?state=page|lit`, and `&theme=light` for the light theme. `lit` is how an agent's `jump` with settings opens it,
 * the field At work at once lit. The host is a stand-in: the limits are given, and nothing is saved.
 */

const state = new URLSearchParams(location.search).get('state') ?? 'page'
const parents = { settings: { atWork: 3, startsAnHour: 20, depth: 2, answersForMe: false }, never: false, parents: [] }
window.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input)
  const body = url.includes('/host/orchestrator') ? { ok: true, parents } : { ok: false }
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch

createRoot(document.getElementById('root')!).render(
  <div className="bg-background text-foreground min-h-screen w-full min-w-0" data-shot-page>
    <SettingsDialog
      open
      onOpenChange={() => {}}
      load={() => new Promise(() => {})}
      scope="project"
      section="runs"
      project={{ id: 1, name: 'Shop', git: true, home: false, missing: false }}
      baseBranch={{ load: () => new Promise(() => {}), save: () => new Promise(() => {}) } as never}
      target={state === 'lit' ? SUB_SPACE_RUNS_TARGETS.atWork : null}
    />
  </div>,
)
