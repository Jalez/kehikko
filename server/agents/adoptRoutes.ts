import { z } from 'zod'
import { EPIC_SLUG, KEHIKKO_KEY, LIMITS, MODULE_ID, conversationPlaceSchema } from 'kehikot-module-protocol'
import { spendServerPass } from 'kehikot-module-protocol/serve'

import type { Adoption } from './adoption.ts'

/**
 * The routes of adopting a tracker item no epic names (protocol 2.88.0; `adoption.ts`):
 *
 *  - `GET  /host/inbox/adoption?project=N&module=M&id=I&kehikko=K` — what the page offers (`inboxAdoptionResult`), its agent from kehikko K.
 *  - `GET  /host/inbox/afters?project=N` — each item's line after its last adopt or untrack.
 *  - `POST /host/inbox/adopt` — `{ project, module, id, epic, parts?, kehikko?, task?, also? }`.
 *  - `POST /host/inbox/untrack` — `{ project, module, id }`.
 *  - `POST /host/inbox/undo` — `{ project, module, id }`.
 *  - `GET  /host/inbox/untracked?project=N`, `POST /host/inbox/retrack` `{ project, id }` — Settings › Trackers.
 *  - `POST /host/inbox/task` — `{ project, module, id, kehikko, agent?, from? }`: a new session of the agent the person
 *    chose (`agent`), or else that kehikko's (its primary, or its only one), started with a short prompt naming the item
 *    (`startTask`) and filed where the person stands (`from`: `{ epic, parts, space? }`). Answered within a few seconds
 *    with how far it got (`AdoptTask`); what it comes to after that is news, read again at `/host/inbox/adoption`.
 *
 * Every one is the page's alone (`PAGE_ONLY` in `guard.ts`): conversation titles are read, and the
 * person's acts are taken, nowhere else. The page holds each act to the person's fresh press in the
 * frame that asked. No MCP tool reaches any of them.
 *
 *  - `GET  /host/server-pass?pass=P` — `{ ok, minted }`: whether this host minted a pass it sent a module
 *    with a service call (`HOST_PASS_PATH`, `vouchHost`). For programs; spent by the asking.
 */

export const ADOPT_ROUTES = [
  '/host/inbox/adoption',
  '/host/inbox/afters',
  '/host/inbox/adopt',
  '/host/inbox/untrack',
  '/host/inbox/undo',
  '/host/inbox/untracked',
  '/host/inbox/retrack',
  '/host/inbox/task',
] as const

export interface AdoptRouteDeps {
  adoption: Adoption
  /** Items the person said not to track in a project. */
  untracked(project: number): { id: string; ref: string; title: string; at: number }[]
  hasProject(project: number): boolean
}

const reply = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

const project = z.number().int().positive()
const key = z.object({ project, module: z.string().min(1).max(64), id: z.string().min(1).max(LIMITS.ACTIVITY_ID) })
const adoptBody = key.extend({
  epic: z.string().regex(EPIC_SLUG),
  parts: z.array(z.string().regex(EPIC_SLUG)).max(LIMITS.PARTS).default([]),
  kehikko: z.string().regex(KEHIKKO_KEY).nullable().default(null),
  task: z.object({ module: z.string().min(1).max(64), session: z.string().min(1).max(128) }).nullable().default(null),
  also: z.array(z.string().min(1).max(128)).max(20).default([]),
  /* The space to adopt into, at any depth, by its path of ids (protocol 2.89.0); its first id is `epic`. */
  space: z.array(z.string().regex(EPIC_SLUG)).min(1).max(LIMITS.SPACE_DEPTH).nullable().default(null),
})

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
  if (url.pathname === '/host/inbox/afters') return reply({ ok: true, afters: deps.adoption.afters(project) })
  if (url.pathname === '/host/inbox/untracked') return reply({ ok: true, untracked: deps.untracked(project) })
  if (url.pathname !== '/host/inbox/adoption') return reply({ ok: false, error: `${url.pathname} answers POST.` }, 405)
  const module = url.searchParams.get('module') ?? ''
  const item = url.searchParams.get('id') ?? ''
  if (!module || !item) return reply({ ok: false, error: 'Name the item: module and id.' }, 400)
  return reply({ ok: true, adoption: await deps.adoption.adoption(project, module, item, kehikkoIn(url.searchParams.get('kehikko'))) })
}

const kehikkoIn = (said: unknown): string | null => (typeof said === 'string' && KEHIKKO_KEY.test(said) ? said : null)

const retrackBody = z.object({ project, id: z.string().min(1).max(LIMITS.ACTIVITY_ID) })
/** Who does it and where the person stands; anything else in them is as if not said. */
const taskBody = z.object({
  agent: z.string().regex(MODULE_ID).nullable().catch(null).default(null),
  from: conversationPlaceSchema.pick({ epic: true, parts: true, space: true }).catch({ epic: null, parts: [] }).default({ epic: null, parts: [] }),
})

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
  '/host/inbox/adopt': async (deps, raw) => {
    const got = adoptBody.safeParse(raw)
    if (!got.success || !deps.hasProject(got.data.project)) return reply({ ok: false, error: 'That is not an adoption Kehikot takes.' }, 400)
    const b = got.data
    return reply({ ok: true, result: await deps.adoption.adopt(b.project, b.module, b.id, b.epic, b.parts, b.kehikko, b.task, b.also, b.space) })
  },
  '/host/inbox/untrack': onItem((deps, b) => deps.adoption.untrack(b.project, b.module, b.id)),
  '/host/inbox/undo': onItem((deps, b) => deps.adoption.undo(b.project, b.module, b.id)),
  '/host/inbox/task': onItem((deps, b, raw) => {
    const { agent, from } = taskBody.parse(raw)
    return deps.adoption.startTask(b.project, b.module, b.id, kehikkoIn((raw as { kehikko?: unknown }).kehikko), agent, from)
  }),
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
