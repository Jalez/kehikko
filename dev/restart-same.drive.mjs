/*
 * Nothing the page reads changes because the host restarted (`test/restart-same.test.ts`), on a scratch host
 * (`dev/scratch-host.mjs`):
 *
 *     node dev/restart-same.drive.mjs      # CHECK=1 exits 1 on a difference; KEEP=1 keeps the scratch folder
 *
 * The class "stale after a restart": the host keeps something only in memory, or rebuilds it from disk
 * differently, and the person finds it gone, back, or changed after an update or a relaunch. The host is booted,
 * the project is given spaces, a pin, a notice, Inbox lines and a finished space through the page's own routes,
 * and then every GET route the host declares is read (`GETS`, every one of `server/`'s; a route left out says why
 * in `SKIPPED`). The host restarts on the same folder (`relaunchHost`, as the app does after an update) and every
 * route is read again: what differs, past what only says WHEN (`VOLATILE`), is printed, and is a bug until it is
 * listed in `KNOWN` with why.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { bootHost, fixtureEpic, HOST, relaunchHost, scratch, stop } from './scratch-host.mjs'

/** GET routes not read, and why: they act, stream, or say how the process itself is doing. */
export const SKIPPED = {
  '/mcp': 'the agents’ door, a stream: what it answers is read through the page’s routes',
  '/host/watch': 'a stream of news: says only that there is something to re-read',
  '/host/health': 'the process’s own health: a fresh process is a fresh answer',
  '/host/startup': 'how long this process took to start',
  '/host/diagnostics': 'the process’s own counters',
  '/host/perf': 'a recording of this process',
  '/host/logs': 'the log’s lines, which the restart itself writes',
  '/host/restart/state': 'what the restart itself is doing',
  '/host/agent-reload': 'an action: reloads an agent’s tools',
  '/host/agent-restart': 'an action: restarts an agent conversation',
  '/host/service-calls/start': 'an action: starts a service call',
  '/host/uninstall': 'what an uninstall would take: read from the disk each time, and asks the modules',
  '/host/module-release': 'a module’s release, read from GitHub',
  '/host/module-intro': 'a module’s introduction, read from its door',
  '/host/updates': 'what the release feeds say now',
  '/host/versions': 'the release feeds',
  '/host/whats-new': 'the release notes, read from GitHub',
  '/host/hello': 'the page’s greeting, which carries this process’s launch',
  '/host/is-project': 'asks about a folder named in the request',
  '/host/project-named': 'asks about a name in the request',
  '/host/step-record': 'asks about a step named in the request',
  '/host/sessions/movable': 'asks about a session named in the request',
  '/host/inbox/link': 'asks about an item named in the request',
  '/host/spaces/preview': 'asks about an edit named in the request',
  '/host/tracker': 'asks a tracker',
  '/host/quiet': 'whether the modules are busy this moment',
  '/host/visits': 'the traffic of this process',
  '/host/messages': 'agent messages: read with a conversation’s key',
}

/** Keys that say when, or which process, and nothing else. */
/* `boot` names the host process, and `swept` counts that process's sweeps from 1: per process by design, compared
   only within one (`newerReading`, `test/quiet-start.test.ts`). */
const VOLATILE = /^(at|rev|revision|since|ms|pid|port|uptime|started|startedAt|seenAt|time|ts|age|until|last|lastAt|now|updatedAt|checkedAt|readAt|generation|launch|nonce|token|cookie|boot|swept)$/i

/** How long a route that differs right after a restart is read again before the difference is the finding. */
const SETTLE_MS = 30_000

/** A difference after a restart that is known, and why it is right. Empty is the goal. */
export const KNOWN = {
  '/host/module-addresses': 'its `check.host` is minted per start, and the page checks its frame address against this process again (`src/host/addressCheck.ts`)',
}

/** Every GET route `server/` declares. */
export function getRoutes() {
  const routes = new Set()
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (/\.ts$/.test(entry.name)) for (const m of readFileSync(path, 'utf8').matchAll(/method: 'GET', path: '([^']+)'/g)) routes.add(m[1])
    }
  }
  walk(join(HOST, 'server'))
  return [...routes].sort()
}

/** A reading with what says only when taken out, keys sorted. */
function steady(value) {
  if (Array.isArray(value)) return value.map(steady)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) if (!VOLATILE.test(key)) out[key] = steady(value[key])
    return out
  }
  return value
}

/** Where two readings part, as paths. */
function differ(a, b, at = '', out = []) {
  if (out.length > 20) return out
  if (JSON.stringify(a) === JSON.stringify(b)) return out
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    if (Array.isArray(a) && a.length !== b.length) {
      out.push(`${at}: ${a.length} items, then ${b.length}`)
      return out
    }
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) differ(a[key], b[key], `${at}.${key}`, out)
    return out
  }
  out.push(`${at}: ${JSON.stringify(a)?.slice(0, 120)} → ${JSON.stringify(b)?.slice(0, 120)}`)
  return out
}

/** What a person and their agents leave behind in an hour: spaces made, moved and finished, a pin, Inbox lines. */
async function seed(send, project, canvas) {
  await fixtureEpic(project.path, 'thesis', 'Thesis')
  await fixtureEpic(project.path, 'billing', 'Billing')
  await send('POST', '/host/spaces', { project: project.id, create: { parent: ['thesis'], name: 'Methods', id: 'methods' } })
  await send('POST', '/host/spaces', { project: project.id, create: { parent: ['billing'], name: 'Invoices', id: 'invoices' } })
  await send('POST', '/host/spaces', { project: project.id, move: { path: ['billing', 'invoices'], parent: ['thesis'] } })
  await send('PATCH', '/host/subject', { project: project.id, epic: 'thesis', parts: ['methods'] })
  await send('POST', '/host/pinned-places', { pin: { project: project.id, kehikko: canvas.key, epic: 'thesis', scope: 'epic', parts: ['methods'] } })
  await send('POST', '/host/inbox/notice', { project: project.id, module: 'kehikot.alpha', name: 'Alpha', line: { epic: 'thesis', message: 'Alpha finished a run', level: 'done', refs: [] } })
  await send('POST', '/host/inbox/report', { project: project.id, module: 'kehikot.alpha', name: 'Alpha', items: [{ id: 'one', state: 'attention', label: 'Alpha needs you' }] })
  await send('POST', '/host/spaces/finish', { project: project.id, space: ['billing'] })
}

async function main() {
  const check = process.env.CHECK === '1'
  await bootHost('restart-same')
  const api = `http://127.0.0.1:${scratch.api}`
  const origin = `http://127.0.0.1:${scratch.page}`
  const cookie = scratch.cookie ? `${scratch.cookie.name}=${scratch.cookie.value}` : ''
  const headers = { 'content-type': 'application/json', origin, ...(cookie ? { cookie } : {}) }
  const send = async (method, path, body) => {
    const response = await fetch(`${api}${path}`, { method, headers, body: JSON.stringify(body) })
    if (!response.ok) console.log(`seed: ${method} ${path} answered ${response.status}: ${(await response.text()).slice(0, 160)}`)
  }

  const listed = await (await fetch(`${api}/host/canvases`, { headers })).json()
  const project = listed.projects.find((one) => one.path.endsWith('project-a'))
  const canvas = listed.canvases.find((one) => one.project === project.id)

  await seed(send, project, canvas)

  const routes = getRoutes().filter((route) => !(route in SKIPPED))
  const query = `project=${project.id}&kehikko=${encodeURIComponent(canvas.key)}&canvas=${canvas.id}`
  const readOne = async (route) => {
    try {
      const response = await fetch(`${api}${route}?${query}`, { headers, signal: AbortSignal.timeout(15_000) })
      const text = await response.text()
      let body = text
      try {
        body = JSON.parse(text)
      } catch {}
      return { status: response.status, body: steady(body) }
    } catch (error) {
      return { status: 'unread', body: String(error?.message ?? error) }
    }
  }
  const read = async () => {
    const out = {}
    for (const route of routes) out[route] = await readOne(route)
    return out
  }
  /* Settle, as a person does not restart within a second of writing. */
  await new Promise((done) => setTimeout(done, 1500))
  const before = await read()
  await relaunchHost()
  await new Promise((done) => setTimeout(done, 1500))
  const after = await read()

  const found = []
  for (const route of routes) {
    let paths = differ(before[route], after[route])
    if (!paths.length) continue
    if (route in KNOWN) {
      console.log(`known: ${route} (${KNOWN[route]})`)
      continue
    }
    /* Something worked out after the start (a git status, a scan) may come a moment late: read again until
       `SETTLE_MS`. One that comes back is said, as late; one that never does is the bug this looks for. */
    const restarted = Date.now()
    while (paths.length && Date.now() - restarted < SETTLE_MS) {
      await new Promise((done) => setTimeout(done, 1000))
      paths = differ(before[route], await readOne(route))
    }
    if (!paths.length) {
      console.log(`late: ${route} reads the same again ${Math.round((Date.now() - restarted) / 1000)} s after the first read`)
      continue
    }
    found.push(route)
    console.log(`DIFFERS after a restart: ${route}\n  ${paths.slice(0, 8).join('\n  ')}`)
  }
  if (process.env.SAY === '1') for (const route of routes) console.log(`${String(before[route].status).padEnd(6)} ${route} ${JSON.stringify(before[route].body).length} bytes`)
  console.log(`${routes.length} routes read before and after a restart; ${found.length} differ`)
  stop()
  if (check && found.length) process.exit(1)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error)
    stop()
    process.exit(1)
  })
}
