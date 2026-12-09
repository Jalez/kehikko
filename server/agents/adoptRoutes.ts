import { z } from 'zod'
import { LIMITS } from 'kehikot-module-protocol'
import { spendServerPass } from 'kehikot-module-protocol/serve'

import type { Adoption } from './adoption.ts'
import type { AskedReads } from '../base/settled.ts'

/**
 * The routes of adopting a tracker item no epic names (protocol 2.88.0; `adoption.ts`):
 *
 *  - `GET  /host/inbox/afters?project=N` — each item's line after its last adopt or untrack.
 *  - `POST /host/inbox/untrack` — `{ project, module, id }`.
 *  - `POST /host/inbox/undo` — `{ project, module, id }`: the Undo on an item's line, whoever adopted it.
 *  - `GET  /host/inbox/untracked?project=N`, `POST /host/inbox/retrack` `{ project, id }` — Settings › Trackers.
 *
 * Every one is the page's alone (`PAGE_ONLY` in `guard.ts`): conversation titles are read, and the
 * person's acts are taken, nowhere else. Agents adopt at the door instead (`read_unadopted`, `adopt_item`,
 * the `/kehikko-spaces` skill), and the host starts no conversation to adopt.
 *
 *  - `GET  /host/server-pass?pass=P` — `{ ok, minted }`: whether this host minted a pass it sent a module
 *    with a service call (`HOST_PASS_PATH`, `vouchHost`). For programs; spent by the asking.
 */

export const ADOPT_ROUTES = [
  '/host/inbox/afters',
  '/host/inbox/untrack',
  '/host/inbox/undo',
  '/host/inbox/untracked',
  '/host/inbox/retrack',
] as const

export interface AdoptRouteDeps {
  adoption: Adoption
  /** Items the person said not to track in a project. */
  untracked(project: number): { id: string; ref: string; title: string; at: number }[]
  hasProject(project: number): boolean
  /** The page's reads, remembered by project so the host can tell when what they answer moved (#548, `server/base/settled.ts`). */
  asked: Pick<AskedReads, 'read'>
}

const reply = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

const project = z.number().int().positive()
const key = z.object({ project, module: z.string().min(1).max(64), id: z.string().min(1).max(LIMITS.ACTIVITY_ID) })
const BODY_MAX = 64 * 1024

async function bodyOf(request: Request): Promise<unknown> {
  const text = await request.text()
  if (text.length > BODY_MAX) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** The GETs about one project, by path: each answers what it holds. */
async function read(deps: AdoptRouteDeps, project: number, url: URL): Promise<Response> {
  if (url.pathname === '/host/inbox/afters') return reply({ ok: true, afters: deps.asked.read(String(project), 'afters', () => deps.adoption.afters(project)) })
  if (url.pathname === '/host/inbox/untracked') return reply({ ok: true, untracked: deps.untracked(project) })
  return reply({ ok: false, error: `${url.pathname} answers POST.` }, 405)
}

const retrackBody = z.object({ project, id: z.string().min(1).max(LIMITS.ACTIVITY_ID) })
type Act = (deps: AdoptRouteDeps, raw: unknown) => Promise<Response> | Response

/** An act on one item (`key`), refused in words when the body names none. */
const onItem =
  (act: (deps: AdoptRouteDeps, b: z.infer<typeof key>, raw: unknown) => unknown): Act =>
  async (deps, raw) => {
    const got = key.safeParse(raw)
    if (!got.success || !deps.hasProject(got.data.project)) return reply({ ok: false, error: 'That names no item of a project of yours.' }, 400)
    return reply({ ok: true, result: await act(deps, got.data, raw) })
  }

/** The POSTs, by path. */
const ACTS: Readonly<Record<string, Act>> = {
  '/host/inbox/retrack': (deps, raw) => {
    const got = retrackBody.safeParse(raw)
    if (!got.success || !deps.hasProject(got.data.project)) return reply({ ok: false, error: 'That is not an item to track again.' }, 400)
    return reply({ ok: true, changed: deps.adoption.retrack(got.data.project, got.data.id) })
  },
  '/host/inbox/untrack': onItem((deps, b) => deps.adoption.untrack(b.project, b.module, b.id)),
  '/host/inbox/undo': onItem((deps, b) => deps.adoption.undo(b.project, b.module, b.id)),
}

export function adoptRoutes(deps: AdoptRouteDeps) {
  return async function handle(request: Request, url: URL): Promise<Response | null> {
    if (url.pathname === '/host/server-pass') {
      if (request.method !== 'GET') return reply({ ok: false, error: '/host/server-pass answers GET.' }, 405)
      return reply({ ok: true, minted: spendServerPass(url.searchParams.get('pass')) })
    }
    if (!(ADOPT_ROUTES as readonly string[]).includes(url.pathname)) return null
    if (request.method === 'GET') {
      const id = Number(url.searchParams.get('project'))
      if (!Number.isInteger(id) || id <= 0 || !deps.hasProject(id)) return reply({ ok: false, error: 'That names no project.' }, 400)
      return read(deps, id, url)
    }
    if (request.method !== 'POST') return reply({ ok: false, error: `${url.pathname} answers GET or POST.` }, 405)
    const act = ACTS[url.pathname]
    return act ? act(deps, await bodyOf(request)) : reply({ ok: false, error: `${url.pathname} answers GET.` }, 405)
  }
}
