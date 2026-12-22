/**
 * The door's guard and the page's routes: who a write is answered for.
 */
import { ADOPT_ROUTES } from '../../server/agents/adoptRoutes.ts'
import { pageOnlyPaths } from '../../server/base/routes.ts'
import { PAGE_ONLY } from '../../server/guard.ts'
/* Loaded for its assert: every tool of the door is classified (`assertEveryToolIsClassified`), or this throws. */
import '../../server/mcp/orchestratorGuard.ts'
import { ROUTE_TABLES } from '../../server/routeTables.ts'
import { type Check, read, sameList, slice, sourcesUnder, withoutComments } from './source.ts'

const specs = Object.entries(ROUTE_TABLES).flatMap(([table, routes]) => Object.entries(routes).map(([name, spec]) => ({ table, name, ...spec })))

/** A desk's route table, as spelled in its source: `export const X = { … } as const satisfies RouteTable`. */
const TABLE = /^export const (\w+) = \{\n(?:  .*\n)*?\} as const satisfies RouteTable/gm

/**
 * Every path only this host's page may write to. A path added here is a route the page alone presses; a path taken
 * off is a write that agents and programs could then make. Neither happens without this list changing with it.
 */
const PAGE_ONLY_PATHS = [
  '/host/agent-reload', '/host/agent-restart', '/host/agent-restarts/seen', '/host/arranging', '/host/base-branch', '/host/connect/apps', '/host/connect/routes',
  '/host/connections', '/host/development', '/host/frame-code', '/host/headers', '/host/inbox/act', '/host/inbox/adopt-many', '/host/inbox/afters',
  '/host/inbox/answer', '/host/inbox/batch/undo', '/host/inbox/clearing/undo', '/host/inbox/migrate', '/host/inbox/notice', '/host/inbox/report',
  '/host/inbox/retrack', '/host/inbox/say', '/host/inbox/undo', '/host/inbox/untrack', '/host/inbox/untrack-many', '/host/inbox/untracked', '/host/inbox/use',
  '/host/instance-view', '/host/kehikko-settings', '/host/kehikko-skills', '/host/kehikot/copy', '/host/layouts', '/host/log', '/host/logs/open',
  '/host/merge-stack', '/host/messages/clear', '/host/messages/mute', '/host/messages/say', '/host/mine/add', '/host/mine/adopt', '/host/mine/check', '/host/mine/install',
  '/host/mine/remove', '/host/module-addresses/check', '/host/module-settings', '/host/module-settings/file', '/host/module-settings/list',
  '/host/module-settings/set', '/host/notices/act', '/host/notices/reply', '/host/notices/use', '/host/notices/write', '/host/objective', '/host/onboarding',
  '/host/orchestrator/ask', '/host/orchestrator/cancel', '/host/orchestrator/choose', '/host/orchestrator/settings', '/host/orchestrator/start', '/host/orchestrator/stop',
  '/host/orchestrator/switch', '/host/orchestrator/take-back', '/host/perf/record', '/host/perf/reveal', '/host/perf/stop', '/host/pinned-places',
  '/host/press-pass', '/host/pressed', '/host/projects/followed', '/host/projects/locate', '/host/restart-anyway', '/host/restart-module',
  '/host/restart/now', '/host/restart/queue', '/host/service-calls/offer', '/host/service-calls/start', '/host/sessions/move', '/host/settings',
  '/host/skills', '/host/space-kehikot', '/host/spaces/checkout', '/host/spaces/edit', '/host/spaces/finish', '/host/spaces/purge', '/host/spaces/reopen',
  '/host/spaces/restore', '/host/startup', '/host/steps/cancel', '/host/stop-module', '/host/storage', '/host/storage/before', '/host/tracker/refresh',
  '/host/trackers', '/host/uninstall', '/host/unused-folders', '/host/updates/cancel', '/host/updates/step-back', '/host/visits', '/host/whats-new/mentions',
]

/** Answered to programs and agents as well as the page: never page-only. */
const NOT_PAGE_ONLY = ['/host/updates', '/host/restart', '/host/canvases', '/host/projects', '/host/subject', '/host/epics', '/host/spaces', '/host/modules', '/host/versions', '/host/start', '/host/call', '/host/tools', '/host/agent', '/host/hello', '/host/health', '/host/quiet', '/host/open', '/host/watch', '/mcp', '/host/inbox', '/host/messages', '/host/mine', '/host/server-ask']

export const ORCHESTRATOR_GUARD: Check = {
  name: 'the orchestrator guard runs in call(), before any tool',
  replaces: 'parents.test.ts › the guard covers every tool of the door',
  problems() {
    /* That every tool is classified is asserted at load (`assertEveryToolIsClassified`); importing the guard runs it. */
    const body = withoutComments(slice(read('server/mcp/mcp.ts'), 'export async function call('))
    const guard = body.indexOf('orchestratorGuard(')
    const runs = [...body.matchAll(/\btool\.run\(/g)].map((hit) => hit.index ?? -1)
    if (!body) return ['server/mcp/mcp.ts has no `export async function call(`: the door dispatch moved; point this check at it.']
    if (guard < 0) return ['call() in server/mcp/mcp.ts no longer asks orchestratorGuard: a run a parent space started would call every tool unheld.']
    if (!runs.length) return ['call() in server/mcp/mcp.ts runs no tool: the door dispatch moved; point this check at it.']
    const before = runs.filter((at) => at < guard)
    return before.length ? ['call() in server/mcp/mcp.ts runs a tool before it asks orchestratorGuard.'] : []
  },
}

export const ROUTE_TABLES_AGREE: Check = {
  name: 'PAGE_ONLY and the route tables agree',
  replaces: 'route-tables.test.ts',
  problems() {
    const out: string[] = []
    /* Every route a table declares page-only is in PAGE_ONLY, and PAGE_ONLY is exactly those and the adopt desk's. */
    for (const spec of specs.filter((one) => one.pageOnly)) if (!PAGE_ONLY.includes(spec.path)) out.push(`${spec.table}.${spec.name} (${spec.path}) is declared page-only and is not in PAGE_ONLY.`)
    out.push(...sameList('PAGE_ONLY against the tables and ADOPT_ROUTES', [...PAGE_ONLY].sort(), [...new Set([...pageOnlyPaths(...Object.values(ROUTE_TABLES)), ...ADOPT_ROUTES])].sort()))
    /* A write on a page-only path says so itself. */
    for (const spec of specs.filter((one) => one.method !== 'GET' && PAGE_ONLY.includes(one.path) && !one.pageOnly)) out.push(`${spec.table}.${spec.name}: ${spec.method} ${spec.path} writes to a page-only path and does not say pageOnly.`)
    /* The page-only paths are the ones they were: a change to that is a change to this list. */
    out.push(...sameList('the page-only paths (PAGE_ONLY_PATHS in dev/security/routes.ts)', [...PAGE_ONLY].sort(), [...PAGE_ONLY_PATHS].sort()))
    for (const path of NOT_PAGE_ONLY) if (PAGE_ONLY.includes(path)) out.push(`${path} is answered to programs and agents too, and is in PAGE_ONLY.`)
    if (new Set(PAGE_ONLY).size !== PAGE_ONLY.length) out.push('PAGE_ONLY names a path twice.')
    /* No method and path is answered twice. */
    const keys = specs.map((one) => `${one.method} ${one.path}`)
    for (const key of new Set(keys.filter((one, at) => keys.indexOf(one) !== at))) out.push(`Two route tables answer ${key}.`)
    /* guard.ts spells no path: the list is made from the tables. */
    const guard = read('server/guard.ts')
    const list = guard.slice(guard.indexOf('export const PAGE_ONLY'), guard.indexOf('\n]\n', guard.indexOf('export const PAGE_ONLY')))
    if (!list) out.push('server/guard.ts has no `export const PAGE_ONLY`.')
    if (/'\/host\//.test(withoutComments(list))) out.push('server/guard.ts spells a path in PAGE_ONLY: declare it pageOnly on its route instead.')
    /* Every RouteTable under server/ is one PAGE_ONLY is built from, and no /host/ path is spelled outside its table. */
    const declared: string[] = []
    for (const file of sourcesUnder('server', /\.ts$/)) {
      const source = read(file)
      const tables = [...source.matchAll(TABLE)]
      declared.push(...tables.map((hit) => hit[1]!))
      if (!tables.length) continue
      const rest = withoutComments(tables.reduce((left, hit) => left.replace(hit[0], ''), source))
      const spelled = rest.match(/'\/host\/[^']*'/g) ?? []
      if (spelled.length) out.push(`${file} spells ${[...new Set(spelled)].join(', ')} outside its route table: use the table's path.`)
    }
    out.push(...sameList('route tables declared under server/ against ROUTE_TABLES (server/routeTables.ts)', declared.sort(), Object.keys(ROUTE_TABLES).sort()))
    return out
  },
}
