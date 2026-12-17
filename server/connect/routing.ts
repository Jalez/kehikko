import { ANY_KIND, CONNECT_LIMITS, DELIVERIES, isRouteKind, type ConnectedApp, type ConnectedAppShown, type Delivery, type RouteRow } from '../../src/shared/connect.ts'
import type { ConnectStore } from './connectStore.ts'
import type { Route } from './routeRows.ts'
import { spaceNow, type TreeNode } from './spaceNow.ts'

/**
 * Where an app's events go (`docs/kehikot-connector.md` §2): kind → spaces, deliveries, and whether a conversation is
 * started when nobody is there. In `frame.sqlite`, read on every event, so a change is in force at the next one.
 *
 * `editRoutes` is the one writer: the page (`POST /host/connect/routes`) and the door (`set_connection_route`) both
 * go through it, with the same checks. A space is kept as its path and found again by its last id whenever the route
 * is read (`spaceNow`), so a moved space keeps its routes.
 */

export interface RoutingDeps {
  store: ConnectStore
  projects(): readonly { id: number; name: string; path: string }[]
  tree(root: string): readonly TreeNode[] | null
}

/** One edit: what is left out stays as it is. `spaces: null` takes the route away. */
export interface RouteEdit {
  app?: unknown
  kind?: unknown
  spaces?: unknown
  to?: unknown
  start?: unknown
}

export type RouteEdited = { ok: true; changed: boolean; app: ConnectedApp; kind: string; route: Route | null } | { ok: false; status: 400 | 404; why: string }

export const pathSaid = (path: readonly string[]): string => path.join('/') || '/'

const no = (why: string, status: 400 | 404 = 400): RouteEdited => ({ ok: false, status, why: `${why} Nothing was changed.` })

/** The spaces asked for, each found on the project's live tree; or the sentence that says which is not there. */
function spacesAsked(asked: unknown, tree: readonly TreeNode[], project: string): string[][] | string {
  if (!Array.isArray(asked) || asked.length > CONNECT_LIMITS.ROUTE_SPACES || !asked.every((one) => typeof one === 'string'))
    return `spaces is a list of at most ${CONNECT_LIMITS.ROUTE_SPACES} paths like “shop/checkout” (“/” is Root).`
  const found = new Map<string, string[]>()
  for (const one of asked as string[]) {
    const path = spaceNow(tree, one.split('/').filter(Boolean))
    if (!path) return `${project} has no space ${one.slice(0, 80)}.`
    found.set(pathSaid(path), path)
  }
  return [...found.values()]
}

/** The deliveries asked for, or null when they do not read. */
const deliveriesAsked = (asked: unknown): Delivery[] | null =>
  Array.isArray(asked) && asked.length && asked.every((one) => (DELIVERIES as readonly unknown[]).includes(one)) ? DELIVERIES.filter((one) => asked.includes(one)) : null

/** A route made whole: agents need a space with a conversation, a start needs agents. What was asked and cannot be is refused; what only no longer fits goes. */
function whole(route: Route, edit: RouteEdit): Route | string {
  const hasConversation = route.spaces.some((path) => path.length)
  if (!hasConversation) {
    if (deliveriesAsked(edit.to)?.includes('agents')) return 'Agents are told in a space: give the route one first (Root has no space conversation).'
    route = { ...route, to: ['inbox'] }
  }
  if (!route.to.includes('agents')) {
    if (edit.start === true) return 'A conversation is started for agents in a space: send the kind to agents in one first.'
    route = { ...route, start: false }
  }
  return route
}

const same = (a: Route | null, b: Route | null): boolean => JSON.stringify(a) === JSON.stringify(b)

/** The one writer of routes: one edit of one kind of one app, checked, and written only when it changes something. */
export function editRoutes(deps: RoutingDeps, edit: RouteEdit): RouteEdited {
  const app = typeof edit.app === 'string' ? deps.store.app(edit.app) : null
  if (!app) return no('That app is not one Kehikot knows.', 404)
  if (!isRouteKind(edit.kind)) return no('kind is a kind the app sends, or * for its other kinds.')
  const kind = edit.kind
  const was = deps.store.routes.of(app.id).find((one) => one.kind === kind) ?? null
  if (edit.spaces === null) {
    if (was) deps.store.routes.drop(app.id, kind)
    if (kind === ANY_KIND) deps.store.endOldStart(app.id)
    return { ok: true, changed: was !== null, app, kind, route: null }
  }
  const home = deps.projects().find((one) => one.id === app.projects[0])
  if (!home) return no('This app has no project to deliver to: give it one first.')
  let next: Route = was ?? { kind, project: home.id, spaces: [], to: ['inbox'], start: false }
  if (edit.spaces !== undefined) {
    const spaces = spacesAsked(edit.spaces, deps.tree(home.path) ?? [], home.name)
    if (typeof spaces === 'string') return no(spaces)
    next = { ...next, project: home.id, spaces }
  }
  if (edit.to !== undefined) {
    const to = deliveriesAsked(edit.to)
    if (!to) return no('to is inbox, agents, or both.')
    next = { ...next, to }
  }
  if (edit.start !== undefined) {
    if (typeof edit.start !== 'boolean') return no('start is true or false.')
    next = { ...next, start: edit.start }
  }
  const made = whole(next, edit)
  if (typeof made === 'string') return no(made)
  if (!was && deps.store.routes.of(app.id).length > CONNECT_LIMITS.KINDS) return no(`An app has at most ${CONNECT_LIMITS.KINDS} routes.`)
  if (same(was, made)) return { ok: true, changed: false, app, kind, route: made }
  deps.store.routes.put(app.id, made)
  if (kind === ANY_KIND) deps.store.endOldStart(app.id)
  return { ok: true, changed: true, app, kind, route: made }
}

/** The spaces of a tree as the page lists them, Root first, each by its names. */
function spacesOf(tree: readonly TreeNode[]): { path: string; name: string }[] {
  const out = [{ path: '/', name: 'Root' }]
  const walk = (nodes: readonly TreeNode[], ids: string[], names: string[]) => {
    for (const node of nodes) {
      if (node.deleted) continue
      const path = [...ids, node.id]
      const name = [...names, node.name ?? node.id]
      out.push({ path: path.join('/'), name: name.join(' › ') })
      walk(node.children, path, name)
    }
  }
  walk(tree, [], [])
  return out
}

/** What is known of a kind, in words. */
function kindSaid(sent: { events: number; lastAt: number } | undefined, summary: string | undefined): string {
  const counted = sent ? `${sent.events} sent, last ${new Date(sent.lastAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}` : 'none sent yet'
  return summary ? `${summary} · ${counted}` : counted
}

/** An app as the page and the door are shown it: a row per kind it said, sent or has a route for, then `*`. */
export function shown(deps: RoutingDeps, app: ConnectedApp): ConnectedAppShown {
  const home = deps.projects().find((one) => one.id === app.projects[0])
  const tree = home ? (deps.tree(home.path) ?? []) : []
  const routes = new Map(deps.store.routes.of(app.id).map((one) => [one.kind, one]))
  const sent = new Map(deps.store.sent(app.id).map((one) => [one.kind, one]))
  const said = new Map(app.kinds.map((one) => [one.kind, one.summary]))
  const kinds = [...new Set([...said.keys(), ...sent.keys(), ...routes.keys()])].filter((kind) => kind !== ANY_KIND).sort()
  const row = (kind: string): RouteRow => {
    const route = routes.get(kind)
    return {
      kind,
      said: kind === ANY_KIND ? `Every other kind${deps.store.oldStart(app.id) ? ' · its start switch becomes this route at its next event for agents' : ''}` : kindSaid(sent.get(kind), said.get(kind)),
      route: route ? { spaces: route.spaces.map((path) => pathSaid((route.project === home?.id ? spaceNow(tree, path) : null) ?? path)), to: route.to, start: route.start } : null,
    }
  }
  return { ...app, rows: [...kinds, ANY_KIND].map(row), spaces: spacesOf(tree) }
}
