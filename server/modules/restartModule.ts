import type { Runnable, Startable } from './launch.ts'
import type { Registration } from './registrations.ts'
import { at, type RouteTable } from '../base/routes.ts'

/**
 * "Restart module": a row of every container's Container menu, drawn by the host.
 *
 * ## One path
 *
 * This is not a second way to restart. `restart` in `server.ts` is the one
 * path for the Start button, the retry in the Updates panel and the restart an
 * update does by itself: it stops the process THIS host started by its handle
 * (SIGTERM to its group, never a pattern), waits for the port to come free,
 * runs `run.sh` again with the same environment, and covers the container as
 * `restarting` while it does. This file is the door in front of it for a
 * person's press, and says no in the places the others do not need to.
 *
 * ## Who it is for
 *
 * A module this host started and holds (`held`: its child is in the nursery),
 * or one that is not running at all, which a restart simply starts. Anything
 * else that answers at the module's address was started outside Kehikot (a
 * dev server in a terminal, a copy a previous host left) and is refused with
 * `STARTED_OUTSIDE` before anything is signalled. The server's `restart` is
 * called `heldOnly` from here, so it neither proves nor takes over such a
 * program either: only the held child is ever stopped, by its pid. One
 * registered with only a URL is somebody else's program in every case. A
 * `keep` module is refused by `restart` with its own sentence; "Restart
 * anyway" (`anyway.ts`) is how a person overrides that.
 *
 * ## One at a time
 *
 * A second press while the first is in hand does nothing: it is answered
 * `busy` and nothing is stopped or started. The claim is taken before anything
 * is awaited, so two presses in one tick are still one restart.
 *
 * ## Who can press it
 *
 * A person at the page: the route is in `PAGE_ONLY` (`guard.ts`). An agent asks
 * through `restart_module`, under the person's rule for the module
 * (`src/shared/agentRestart.ts`), which comes to `run` here, never to the route.
 */

/** How long the host waits for the module to answer again before saying it did not. */
export const RESTART_WITHIN_MS = 30_000

/** What a module this host did not start is told. The page says the same on the disabled row. */
export const STARTED_OUTSIDE = 'Started outside Kehikot: restart it where it runs'

export type Restarted =
  | { ok: true; answered: boolean; detail: string[]; presence: unknown }
  | { ok: false; why: string; detail?: string[]; refused?: boolean; kept?: boolean; external?: true }

export interface RestartModuleDeps {
  /** The registration as it is on disk at the press. */
  registration(id: string): Promise<Registration | null>
  startable(registration: Registration | null): Startable
  /** An update, a start or a restart of it is already in hand somewhere else. */
  busy(id: string): boolean
  /** Whether this host holds a live child for it (`Nursery.holds`). */
  held(id: string): boolean
  /** Whether anything at all answers at the registration's address. */
  reached(registration: Registration): Promise<boolean>
  /** Stop the process this host started for it and start it again: `restart` in `server.ts`, `heldOnly`. */
  restart(id: string, registration: Registration, run: Runnable, within: number): Promise<Restarted>
  /** Before the wait for it to come back, which outlasts an idle connection. */
  patient?(request: Request): void
}

/** What a restart answers: the route's body, and what an agent's restart reads. */
export type RestartBody =
  | { ok: true; presence: unknown }
  | { ok: false; why: string; detail?: string[]; busy?: true; external?: true; kept?: true; timedOut?: true }

/** `POST /host/restart-module`: `{ module }`. */
/** What this desk answers (`routes.ts`): a press on a module's Run menu, the page's alone. */
export const RESTART_MODULE_ROUTES = {
  restartModule: { method: 'POST', path: '/host/restart-module', pageOnly: true },
} as const satisfies RouteTable

export function restartModuleDesk(deps: RestartModuleDeps) {
  /** The modules a restart from this door is in hand for. */
  const claimed = new Set<string>()

  /**
   * Whether it is this host's to restart now, as the press and an agent's restart both judge it: the
   * registration and how to run it, or the refusal. `restart_module` reads the same (`refusal`).
   */
  async function judge(id: string): Promise<{ status: number; body: RestartBody & { ok: false } } | { registration: Registration; run: Runnable }> {
    const no = (body: RestartBody & { ok: false }) => ({ status: 409, body })
    const registration = await deps.registration(id)
    if (!registration) return no({ ok: false, why: 'There is no registration for that module.' })
    if (!registration.dir) return no({ ok: false, external: true, why: STARTED_OUTSIDE })
    const can = deps.startable(registration)
    if (!can.ok) return no({ ok: false, why: can.why })
    if (deps.busy(id)) return no({ ok: false, busy: true, why: `${id} is already being started, restarted or updated. Nothing more was done.` })
    /* Something answers that this host did not start: it is left alone. */
    if (!deps.held(id) && (await deps.reached(registration))) return no({ ok: false, external: true, why: STARTED_OUTSIDE })
    return { registration, run: can.run }
  }

  /** Why this host would not restart it now, in a sentence, or null. */
  async function refusal(id: string): Promise<string | null> {
    const judged = await judge(id)
    return 'body' in judged ? judged.body.why : null
  }

  /**
   * One restart, judged and made: what the route answers, as its body and status. The person's press
   * comes here through `route`; an agent's `restart_module`, and the person's answer to its ask in the
   * Inbox, come here directly (`agentRestarts.ts`), so there is one path whoever asks.
   */
  async function run(id: string, request?: Request): Promise<{ status: number; body: RestartBody }> {
    /* Taken before the first await: two presses in one tick are one restart. */
    if (claimed.has(id)) return { status: 409, body: { ok: false, busy: true, why: `${id} is already restarting. Nothing more was done.` } }
    claimed.add(id)
    try {
      const judged = await judge(id)
      if ('body' in judged) return judged
      const { registration, run: runnable } = judged
      if (request) deps.patient?.(request)
      const done = await deps.restart(id, registration, runnable, RESTART_WITHIN_MS)
      if (!done.ok) {
        return { status: 409, body: { ok: false, why: done.why, detail: done.detail ?? [], ...(done.kept ? { kept: true } : {}) } }
      }
      if (!done.answered) {
        return {
          status: 409,
          body: { ok: false, timedOut: true, why: `${id} was started again and has not answered after ${RESTART_WITHIN_MS / 1000} seconds.`, detail: done.detail },
        }
      }
      return { status: 200, body: { ok: true, presence: done.presence } }
    } finally {
      claimed.delete(id)
    }
  }

  async function route(request: Request, url: URL): Promise<Response | null> {
    if (!at(RESTART_MODULE_ROUTES.restartModule, request, url)) return null
    const body = (await request.json().catch(() => null)) as { module?: unknown } | null
    if (!body || typeof body.module !== 'string' || body.module.length === 0 || body.module.length > 64) {
      return reply({ ok: false, why: 'A restart names one module.' }, 400)
    }
    const out = await run(body.module, request)
    return reply(out.body, out.status)
  }

  return { route, run, refusal }
}

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}
