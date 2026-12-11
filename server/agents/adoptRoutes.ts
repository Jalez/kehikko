import { z } from 'zod'
import { LIMITS } from 'kehikot-module-protocol'
import { spendServerPass } from 'kehikot-module-protocol/serve'

import type { Adoption } from './adoption.ts'
import type { Batches } from '../inbox/batches.ts'

/**
 * The routes of adopting a tracker item no epic names (protocol 2.88.0; `adoption.ts`):
 *
 *  - `GET  /host/inbox/afters?project=N` — each item's line after its last adopt or untrack.
 *  - `POST /host/inbox/untrack` — `{ project, module, id }`.
 *  - `POST /host/inbox/undo` — `{ project, module, id }`: the Undo on an item's line, whoever adopted it.
 *  - `GET  /host/inbox/untracked?project=N`, `POST /host/inbox/retrack` `{ project, id }` — Project settings › Trackers.
 *  - `POST /host/inbox/adopt-many` — `{ project, refs, epic, parts? }`, `POST /host/inbox/untrack-many` — `{ project, refs }`,
 *    `POST /host/inbox/batch/undo` — `{ project, id }`: several refs as one act with one Undo (protocol 2.172.0,
 *    `server/inbox/batches.ts`). The page posts them only for a module page's call on the person's fresh press.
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
  '/host/inbox/adopt-many',
  '/host/inbox/untrack-many',
  '/host/inbox/batch/undo',
] as const

export interface AdoptRouteDeps {
  adoption: Adoption
  /** Several refs as one act (protocol 2.172.0). Absent: those routes say so. */
  batches?: Batches
  /** Items the person said not to track in a project. */
  untracked(project: number): { id: string; ref: string; title: string; at: number }[]
  hasProject(project: number): boolean
}

const reply = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

const project = z.number().int().positive()
const key = z.object({ project, module: z.string().min(1).max(64), id: z.string().min(1).max(LIMITS.ACTIVITY_ID) })
const BODY_MAX = 64 * 1024

async function bodyOf(request: Request, max = BODY_MAX): Promise<unknown> {
  const text = await request.text()
  if (text.length > max) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** The GETs about one project, by path: each answers what it holds. */
async function read(deps: AdoptRouteDeps, project: number, url: URL): Promise<Response> {
  if (url.pathname === '/host/inbox/afters') return reply({ ok: true, afters: deps.adoption.afters(project) })
  if (url.pathname === '/host/inbox/untracked') return reply({ ok: true, untracked: deps.untracked(project) })
  return reply({ ok: false, error: `${url.pathname} answers POST.` }, 405)
}

const retrackBody = z.object({ project, id: z.string().min(1).max(LIMITS.ACTIVITY_ID) })
const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(LIMITS.ACTIVITY_ID)
const refs = z.array(z.string().min(1).max(LIMITS.REF)).min(1).max(LIMITS.BATCH_REFS)
const adoptManyBody = z.object({ project, refs, epic: slug, parts: z.array(slug).max(LIMITS.PARTS).default([]) })
const untrackManyBody = z.object({ project, refs })
const BATCH_BODY_MAX = LIMITS.BATCH_REFS * (LIMITS.REF + 8) + 4096

/** A batch act, refused in words when the body is not one or no store answers. */
const onBatch =
  <S extends z.ZodTypeAny>(schema: S, act: (batches: Batches, b: z.infer<S>) => unknown): Act =>
  async (deps, raw) => {
    const got = schema.safeParse(raw)
    if (!got.success || !deps.hasProject((got.data as { project: number }).project)) return reply({ ok: false, error: 'That names no references of a project of yours.' }, 400)
    if (!deps.batches) return reply({ ok: false, error: 'This Kehikot does not act on several references at once.' }, 400)
    return reply({ ok: true, result: await act(deps.batches, got.data) })
  }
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
  '/host/inbox/adopt-many': onBatch(adoptManyBody, (batches, b) => batches.adoptMany(b.project, b.refs, b.epic, b.parts)),
  '/host/inbox/untrack-many': onBatch(untrackManyBody, (batches, b) => batches.untrackMany(b.project, b.refs)),
  '/host/inbox/batch/undo': onBatch(retrackBody, (batches, b) => batches.undo(b.project, b.id)),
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
    const big = url.pathname === '/host/inbox/adopt-many' || url.pathname === '/host/inbox/untrack-many'
    return act ? act(deps, await bodyOf(request, big ? BATCH_BODY_MAX : BODY_MAX)) : reply({ ok: false, error: `${url.pathname} answers GET.` }, 405)
  }
}
