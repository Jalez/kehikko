import { z } from 'zod'
import { KEHIKKO_KEY, LIMITS, MODULE_ID, conversationPlaceSchema } from 'kehikot-module-protocol'

import { json, routes, type RouteTable } from '../base/routes.ts'
import type { ServiceCalls } from './serviceCalls.ts'
import type { AskedReads } from '../base/settled.ts'

/**
 * The routes of a module's page calling another module's service (`services.call`, protocol 2.116.0;
 * `serviceCalls.ts`). The page relays the call; the person decides in its dialog.
 *
 *  - `POST /host/service-calls/offer` — `{ module, project, kehikko, params }`: what the dialog shows
 *    (`StartOffer`), or the answer the call gets instead. Starts nothing.
 *  - `POST /host/service-calls/start` — the same with `from` (where the person stands), `agent` (the one
 *    chosen of those offered) and `again` (one nothing is known of is made again): the person's press on
 *    Start. Answered within a few seconds with how far it got (`StartState`).
 *  - `GET  /host/service-calls/start?project=N&id=I` — one start as it stands, read again on news.
 *  - `GET  /host/service-calls/drafts?project=N` — the conversations open now that only read for a module's draft
 *    (protocol 2.126.0), each shown beneath that module's container; read again on news.
 *
 * Both POSTs are the page's alone (`PAGE_ONLY`): a program that could start one would be an agent that
 * starts agents with no limit, and what `offer` answers is what the person is asked about. No MCP tool
 * reaches any of them.
 */
export const SERVICE_CALL_ROUTES = {
  offer: { method: 'POST', path: '/host/service-calls/offer', pageOnly: true },
  start: { method: 'POST', path: '/host/service-calls/start', pageOnly: true },
  state: { method: 'GET', path: '/host/service-calls/start' },
  drafts: { method: 'GET', path: '/host/service-calls/drafts' },
} as const satisfies RouteTable

/** A body of 64 KB as JSON, and what says where it is from. */
const BODY_MAX = LIMITS.SERVICE_CALL_BYTES + 16 * 1024

const callBody = z.object({
  module: z.string().regex(MODULE_ID),
  project: z.number().int().positive(),
  kehikko: z.string().regex(KEHIKKO_KEY).nullable().catch(null).default(null),
  params: z.unknown(),
})
/** Where the person stands: where a start that names no space works (protocol 2.138.0). */
const fromBody = conversationPlaceSchema.pick({ epic: true, parts: true, space: true }).catch({ epic: null, parts: [] }).default({ epic: null, parts: [] })
const offerBody = callBody.extend({ from: fromBody })
const startBody = callBody.extend({
  from: fromBody,
  agent: z.string().regex(MODULE_ID).nullable().catch(null).default(null),
  again: z.boolean().catch(false).default(false),
})

async function bodyOf(request: Request): Promise<unknown> {
  const text = await request.text().catch(() => '')
  if (!text || text.length > BODY_MAX) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** `asked`: the page's reads, remembered by project so the host can tell when what they answer moved (#548, `server/base/settled.ts`). */
export function serviceCallDesk({ calls, hasProject, asked }: { calls: ServiceCalls; hasProject(project: number): boolean; asked: Pick<AskedReads, 'read'> }) {
  const malformed = () => json({ ok: false, error: 'That is not a call this host takes.' }, 400)
  return routes(SERVICE_CALL_ROUTES, {
    offer: async (request) => {
      const got = offerBody.safeParse(await bodyOf(request))
      if (!got.success || !hasProject(got.data.project)) return malformed()
      return json({ ok: true, ...(await calls.offer({ ...got.data, params: got.data.params ?? null })) })
    },
    start: async (request) => {
      const got = startBody.safeParse(await bodyOf(request))
      if (!got.success || !hasProject(got.data.project)) return malformed()
      return json({ ok: true, start: await calls.start({ ...got.data, params: got.data.params ?? null }) })
    },
    state: (_request, url) => {
      const project = Number(url.searchParams.get('project'))
      const id = Number(url.searchParams.get('id'))
      const state = Number.isInteger(project) && Number.isInteger(id) ? calls.state(project, id) : null
      return state ? json({ ok: true, start: state }) : json({ ok: false, error: 'That names nothing that was started in this project.' }, 404)
    },
    drafts: (_request, url) => {
      const project = Number(url.searchParams.get('project'))
      if (!Number.isInteger(project) || !hasProject(project)) return json({ ok: false, error: 'That is not a project here.' }, 404)
      return json({ ok: true, drafts: asked.read(String(project), 'drafts', () => calls.drafts(project)) })
    },
  })
}
