import { bearerOf } from 'kehikot-module-protocol/serve'

import { CONNECT_LIMITS, CONNECT_PATHS, CONNECT_REFUSED, CONNECT_SAYS, eventSchema, helloSchema, isAppId, type ConnectedApp } from '../../src/shared/connect.ts'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import { deliver, sayList, type DeliverDeps } from './deliver.ts'
import { editRoutes, shown, type RouteEdit } from './routing.ts'

/**
 * Connected apps' doors (`docs/app-connectors.md`).
 *
 *  - `POST /connect/v1/hello` and `POST /connect/v1/events`: an app, from a program on this machine, with its own
 *    token as its bearer. The guard lets these through without the launch secret and holds them to no browser and
 *    JSON (`guard.ts`, rule 2a); the token is checked here, by its fingerprint.
 *  - `GET /host/connect/apps`: the apps and where each kind goes, for Settings › Connected apps. Never a token.
 *  - `POST /host/connect/routes`: one edit of one kind's route (`editRoutes`). Page only; an agent's is the door's.
 *  - `POST /host/connect/apps`: the person's acts — add an app (its token said once), a new token, revoke, its
 *    projects, and Send a test event. Page only: a program that could add an app could mint itself a door.
 */
export const CONNECT_ROUTES = {
  hello: { method: 'POST', path: CONNECT_PATHS.hello },
  events: { method: 'POST', path: CONNECT_PATHS.events },
  apps: { method: 'GET', path: '/host/connect/apps' },
  act: { method: 'POST', path: '/host/connect/apps', pageOnly: true },
  route: { method: 'POST', path: '/host/connect/routes', pageOnly: true },
} as const satisfies RouteTable

const refuse = (said: { status: number; why: string }) => json({ refused: said.why }, said.status)

/** The JSON body, bounded before it is read; null when it is too big or not JSON. */
async function bodyOf(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; big: boolean }> {
  const length = Number(request.headers.get('content-length') ?? '0')
  if (length > CONNECT_LIMITS.REQUEST_BYTES) return { ok: false, big: true }
  const text = await request.text().catch(() => '')
  if (text.length > CONNECT_LIMITS.REQUEST_BYTES) return { ok: false, big: true }
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false, big: false }
  }
}

const said = (issue: { path: (string | number)[]; message: string } | undefined) =>
  issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'it does not read'

/** A test event: the same road as an app's, where its routes send it, and gone by itself (`TEST_MS`). */
const testEvent = (now: number) => ({
  id: `kehikot-test-${now}`,
  kind: 'kehikot.test',
  title: CONNECT_SAYS.testTitle,
  body: CONNECT_SAYS.testBody,
  test: true,
})

type Asked = { act?: unknown; id?: unknown; name?: unknown; projects?: unknown }

/** The project ids a request names, each one this host knows; null when one is not. */
function projectIds(deps: DeliverDeps, value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length > 50) return null
  const known = new Set(deps.projects().map((one) => one.id))
  return value.every((id) => typeof id === 'number' && known.has(id)) ? (value as number[]) : null
}

/** What the page shows once beside a new token: that it is shown once, and a first event to send with it. */
const tokenSaid = (token: string | null, address: string) => ({
  token,
  said: CONNECT_SAYS.tokenOnce,
  setup: `curl -X POST ${address}${CONNECT_PATHS.events} \\\n  -H 'authorization: Bearer ${token}' -H 'content-type: application/json' \\\n  -d '{"id":"1","kind":"hello","title":"Hello"}'`,
})

/** The person's acts on Settings › Connected apps: add, a new token, revoke, its projects, a test event. */
function personActs(deps: DeliverDeps, asked: Asked, address: string): Response {
  const { store } = deps
  const projects = projectIds(deps, asked.projects)
  const noProjects = () => json({ ok: false, why: 'Pick at least one project it may deliver to.' }, 400)
  if (asked.act === 'add') {
    const name = typeof asked.name === 'string' ? asked.name.trim() : ''
    if (!name || name.length > 80) return json({ ok: false, why: 'Name the app (at most 80 characters).' }, 400)
    if (!projects?.length) return noProjects()
    const made = store.add(name, projects)
    return json({ ok: true, app: made.app, ...tokenSaid(made.token, address) })
  }
  if (!isAppId(asked.id) || !store.app(asked.id)) return json({ ok: false, why: 'That app is not one Kehikot knows.' }, 404)
  const id = asked.id
  if (asked.act === 'rotate') return json({ ok: true, ...tokenSaid(store.rotate(id), address) })
  if (asked.act === 'revoke') {
    const had = store.projectsWithItems()
    store.revoke(id)
    /* Every list said again: the app's items go with it. */
    had.forEach((project) => sayList(deps, project))
    return json({ ok: true })
  }
  if (asked.act === 'projects') {
    if (!projects?.length) return noProjects()
    store.setProjects(id, projects)
    return json({ ok: true, app: store.app(id) })
  }
  if (asked.act === 'test') {
    const out = deliver(deps, store.app(id)!, testEvent((deps.clock ?? Date.now)()))
    return json({ ok: out.status === 202, delivered: out.body }, out.status === 202 ? 200 : out.status)
  }
  return json({ ok: false, why: 'The act is add, rotate, revoke, projects or test.' }, 400)
}

/** An app's request: its token, then its body, then what it asks. */
async function asApp(deps: DeliverDeps, request: Request, then: (app: ConnectedApp, body: unknown) => Response): Promise<Response> {
  const app = deps.store.byToken(bearerOf(request.headers))
  if (!app) return refuse(CONNECT_REFUSED.token)
  const body = await bodyOf(request)
  if (!body.ok) return body.big ? refuse(CONNECT_REFUSED.big) : json({ refused: 'The body is not JSON. Nothing was done.' }, 400)
  return then(app, body.value)
}

export function connectDesk(deps: DeliverDeps, address: () => string = () => ''): Desk {
  return routes(CONNECT_ROUTES, {
    hello: (request) =>
      asApp(deps, request, (app, body) => {
        const hello = helloSchema.safeParse(body)
        if (!hello.success) return json({ refused: `The hello does not read: ${said(hello.error.issues[0])}. Nothing was done.` }, 400)
        deps.store.hello(app.id, hello.data)
        return json({ app: app.id, kinds: hello.data.kinds.length })
      }),
    events: (request) =>
      asApp(deps, request, (app, body) => {
        const event = eventSchema.safeParse(body)
        if (!event.success) return json({ refused: `The event does not read: ${said(event.error.issues[0])}. Nothing was done.` }, 400)
        const out = deliver(deps, app, event.data)
        if (out.status !== 429) return json(out.body, out.status)
        return new Response(JSON.stringify(out.body), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '60' } })
      }),
    apps: () => json({ apps: deps.store.apps().map((app) => shown(deps, app)) }),
    act: async (request) => {
      const body = await bodyOf(request)
      return body.ok ? personActs(deps, (body.value ?? {}) as Asked, address()) : json({ ok: false, why: 'The request does not read.' }, 400)
    },
    route: async (request) => {
      const body = await bodyOf(request)
      const done = editRoutes(deps, (body.ok ? (body.value ?? {}) : {}) as RouteEdit)
      return done.ok ? json({ ok: true }) : json({ ok: false, why: done.why }, done.status)
    },
  })
}
