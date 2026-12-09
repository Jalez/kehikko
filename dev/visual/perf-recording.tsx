import '@/index.css'

import { createRoot } from 'react-dom/client'

import { PerfRecording } from '@/canvas/PerfRecording.tsx'
import type { PerfState } from '@/shared/perf.ts'

/*
 * "Record performance" (Settings › About › Diagnostics) in each of its states, drawn alone for the screenshot
 * workflow (`dev/visual/perf-recording.shots.mjs`, `.github/workflows/visual.yml`): `?state=idle|recording|saving|saved|failed`,
 * and `&theme=light` for the light theme. The host is a stand-in: `/host/perf` answers the state asked for, and the
 * wait for the result never answers, so the picture holds still.
 */

const asked = new URLSearchParams(location.search).get('state') ?? 'idle'
const now = Date.now()
const states: Record<string, PerfState> = {
  idle: { state: 'idle' },
  recording: { state: 'recording', startedAt: new Date(now - 47_000).toISOString(), endsAt: now + 73_000, ms: 120_000, by: 'the page' },
  saving: { state: 'saving', startedAt: new Date(now - 120_000).toISOString() },
  saved: { state: 'saved', dir: '/Users/you/Library/Logs/Kehikot/performance-2026-12-09-1530-12', at: new Date(now).toISOString(), stoppedEarly: false, summary: '# Kehikot performance recording' },
  failed: { state: 'failed', why: 'The recording could not be saved (the disk is full).' },
}
const state = states[asked] ?? states.idle!
window.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input)
  if (url.includes('wait=')) return new Promise<Response>(() => {})
  return new Response(JSON.stringify({ ok: true, auto: asked === 'saved', ...state }), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch

createRoot(document.getElementById('root')!).render(
  <div className="bg-background text-foreground min-h-screen w-full min-w-0 p-3" data-shot-page>
    <PerfRecording />
  </div>,
)
