import { RECORD_MS, type PerfRecorder, type PerfState } from '../base/perfRecorder.ts'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import { fromThePage } from '../base/traffic.ts'

/**
 * "Record performance" (Settings › About › Diagnostics), for the page and for a terminal (`perfRecorder.ts`):
 *
 *  - `GET  /host/perf` — the recorder's state: idle, recording (until when), saving, saved (the folder and the summary
 *    text) or failed. `?wait=<ms>` (at most 25 s) answers when the recording is saved or the time is up, whichever is
 *    first: the page's wait for the result, without a poll.
 *  - `POST /host/perf/record` — start a window: `{ seconds?: number, wait?: boolean }` (5–300 s, default 120). With
 *    `wait: true` the answer comes when the folder is written, with the summary; from a terminal that is one command.
 *  - `POST /host/perf/stop` — end the running window early; it is saved as a full one is.
 *  - `POST /host/perf/reveal` — the last saved folder, shown in the system's file browser. Never a path from the request.
 *  - `POST /host/perf/auto` — `{ on: boolean }`, "Record automatically when slow" (`perfAuto.ts`). Every answer here
 *    carries `auto`, what it is now.
 *
 * Every one is the page's alone: the writes by `PAGE_ONLY`, the read by `fromThePage`, as the CPU reading is. A
 * terminal sends the page's `Origin`. The answer holds the folder's path and the summary, never a file's contents.
 */
export const PERF_ROUTES = {
  state: { method: 'GET', path: '/host/perf' },
  record: { method: 'POST', path: '/host/perf/record', pageOnly: true },
  stop: { method: 'POST', path: '/host/perf/stop', pageOnly: true },
  reveal: { method: 'POST', path: '/host/perf/reveal', pageOnly: true },
  auto: { method: 'POST', path: '/host/perf/auto', pageOnly: true },
} as const satisfies RouteTable

export interface PerfRouteDeps {
  recorder: PerfRecorder
  /** Every origin this host's page is served from. */
  origins: readonly string[]
  /** Lift the idle timeout from a request that waits for a whole window (`patient` in `server.ts`). */
  patient(request: Request): void
  /** Show a folder in the system's file browser. */
  reveal(dir: string): boolean
  /** "Record automatically when slow" (`perfAuto.ts`): read and set. */
  auto: { read(): boolean; write(on: boolean): void }
}

export function perfDesk(deps: PerfRouteDeps): Desk {
  const { recorder } = deps
  const said = (state: PerfState) => ({ ok: true, auto: deps.auto.read(), ...state })
  const pageOnly = (request: Request) => (fromThePage(request, deps.origins) ? null : json({ ok: false, error: 'Only this host’s own page reads this.' }, 403))
  return routes(PERF_ROUTES, {
    state: async (request, url) => {
      const refused = pageOnly(request)
      if (refused) return refused
      const wait = Number(url.searchParams.get('wait') ?? '0')
      if (Number.isFinite(wait) && wait > 0) deps.patient(request)
      return json(said(Number.isFinite(wait) && wait > 0 ? await recorder.wait(wait) : recorder.state()))
    },
    record: async (request) => {
      const body = (await request.json().catch(() => null)) as { seconds?: unknown; wait?: unknown } | null
      const seconds = typeof body?.seconds === 'number' ? body.seconds : RECORD_MS / 1000
      const started = await recorder.start(seconds * 1000, 'the page')
      if (!started.ok) return json({ ok: false, error: started.why, ...started.state }, 409)
      if (body?.wait !== true) return json(said(started.state))
      deps.patient(request)
      return json(said(await recorder.finished()))
    },
    stop: () => json(said(recorder.stop())),
    auto: async (request) => {
      const body = (await request.json().catch(() => null)) as { on?: unknown } | null
      if (typeof body?.on !== 'boolean') return json({ ok: false, error: 'Say { "on": true } or { "on": false }.' }, 400)
      deps.auto.write(body.on)
      return json(said(recorder.state()))
    },
    reveal: () => {
      const state = recorder.state()
      if (state.state !== 'saved') return json({ ok: false, error: 'No recording has been saved since Kehikot started.' }, 404)
      return deps.reveal(state.dir) ? json({ ok: true, dir: state.dir }) : json({ ok: false, error: `The folder could not be shown. It is ${state.dir}.`, dir: state.dir }, 500)
    },
  })
}
