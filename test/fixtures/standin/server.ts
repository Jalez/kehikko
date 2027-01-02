/**
 * A stand-in module for `dev/pages-take-input.drive.mjs`: a page with a text
 * field, a button that counts its presses and a list that scrolls, and one
 * toggle in its header. Everything a person does to a module's page, in the
 * smallest page that lets a driver read whether it arrived.
 *
 *     bun test/fixtures/standin/server.ts <id> <name> <port> <host origins, space-separated>
 *
 * It greets the host the way a real module does (the protocol's `connect`),
 * because a page the host has not greeted is drawn hidden.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { AGENT_DELIVERY, AGENT_TASKS, MANIFEST_KIND, PROTOCOL, SETTINGS_PATH, WELL_KNOWN, manifestSchema, skillPath, type SettingField } from 'kehikot-module-protocol'
import { askHost, callService, serverPassReply, settingsDoor } from 'kehikot-module-protocol/serve'

const [id, name, portText, origins] = process.argv.slice(2)
if (!id || !name || !portText || !origins) throw new Error('usage: server.ts <id> <name> <port> <origins>')
const port = Number(portText)
/* `STANDIN_TRAFFIC=<host origin>`: this one also reads the host's record of traffic, as the
   Monitor does (`traffic:read`), and hands it to a driver at `/traffic?since=<seq>`. */
const trafficHost = process.env.STANDIN_TRAFFIC ?? null
/* `STANDIN_PING=<host origin>`: this one's server also asks the host whether it is there every
   second, as a module's server does (`dev/callers.drive.mjs`). */
const pingHost = process.env.STANDIN_PING ?? null
if (pingHost) setInterval(() => void fetch(`${pingHost}/host/hello`).catch(() => {}), 1000)
/* `STANDIN_JUMP=<view.goto params as JSON>`: this one has a "jump" button that asks the host for that
   move (protocol 2.28.0, `view.goto { project, show }`), as Test runs' does. `STANDIN_SHOWS=1`: this one
   says it shows agent sessions, and draws the `context.show` it is told (`dev/cross-project-jump.drive.mjs`). */
const jump = process.env.STANDIN_JUMP ? (JSON.parse(process.env.STANDIN_JUMP) as Record<string, unknown>) : null
const shows = process.env.STANDIN_SHOWS === '1'
/* `STANDIN_ACTIVITY=<items as JSON>`: a "report" button says these (`activity.set`), for the Inbox toast's drive. */
/* `STANDIN_INBOX=1`: this one shows the person's Inbox (`inbox:person`): a button per item, and the host's Next opened (`dev/go-back.drive.mjs`). */
const inbox = process.env.STANDIN_INBOX === '1'
/* `STANDIN_READS=1`: this one reads as a module showing steps and spaces does, again on every change of what it was
   told and never on a timer (`epics.list`, `steps.status`, `spaces.tree`, `spaces.states`), and says an agent's
   activity every second, as a conversation at work does (`dev/traffic-counts.drive.mjs`, #548), from
   `STANDIN_AGENT_AFTER_MS` (16 s unless said) after its page connects. `STANDIN_READS=4`: four at work. */
const reads = Number(process.env.STANDIN_READS ?? 0) || 0
const agentAfter = Number(process.env.STANDIN_AGENT_AFTER_MS) || 16_000
const activity = process.env.STANDIN_ACTIVITY ? (JSON.parse(process.env.STANDIN_ACTIVITY) as unknown[]) : null
/* `STANDIN_EVENTS=<events as JSON>`: the Inbox events this one declares (protocol 2.31.0), for the events drive. */
/* `STANDIN_MESSAGES=1`: this one's page reads its messages (`agents:message`, `messages.mine`). */
const messages = process.env.STANDIN_MESSAGES === '1'
/* `STANDIN_FOOTER=<footer items as JSON>`: the footer this one declares (protocol 2.38.0) when the host
   says it draws one, for the footer and focus-mode drives. */
const footer = process.env.STANDIN_FOOTER ? (JSON.parse(process.env.STANDIN_FOOTER) as unknown[]) : null
/* `STANDIN_FILTERS=<filter groups as JSON>`: what this one says it can be narrowed by (`filters`), and the choice it is
   told is said on its body (`data-filters`), for `behaviour/features/bar.feature`. */
const filters = process.env.STANDIN_FILTERS ? (JSON.parse(process.env.STANDIN_FILTERS) as unknown[]) : null
/* `STANDIN_REVEAL=over`: this one says `reveal: 'over'` (protocol 2.42.0) and is a terminal-like page:
   a screen of lines whose last line sits on the page's bottom edge, which it keeps above the host's
   rows with `keepInView`, and which counts every resize it sees (`dev/focus-reveal.drive.mjs`). */
const revealOver = process.env.STANDIN_REVEAL === 'over'
/* `STANDIN_STARTS=<services.call body as JSON>`: this one has a "start" button that asks the host to have an
   agent started (protocol 2.116.0), and one that asks with no press; `GET /ask-start?token=…&title=…` has its
   server ask for a conversation (`dev/service-calls.drive.mjs`). */
const starts = process.env.STANDIN_STARTS ? (JSON.parse(process.env.STANDIN_STARTS) as Record<string, unknown>) : null
/* `STANDIN_COVER=1`: this one's page reads its own server through the protocol's `ask` every second and says what the
   protocol says of its server's standing, the cover's own sentence when it is down (`dev/server-blip.drive.mjs`). */
const cover = process.env.STANDIN_COVER === '1'
/* `STANDIN_AGENT=1`: this one says it runs agent sessions (`declares.agentSessions`), so the host counts it among a
   kehikko's agents and it can be the kehikko's primary agent (`behaviour/crown.behaviour.ts`). */
const agentSessions = process.env.STANDIN_AGENT === '1'
/* `STANDIN_TASKS=1`: this one starts agents for others (`agent.tasks`): each start is a new conversation of its own
   (`<id>-run-<n>`), said at once and doing nothing (`behaviour/features/delegating.feature`). */
const tasks = process.env.STANDIN_TASKS === '1'
const pendingTasks = process.env.STANDIN_PENDING_TASKS === '1'
let runs = 0
/* `STANDIN_LONG=list|page`: what there is to scroll fills the page — its list, or its whole document, as a module's
   page does one or the other (`dev/containers-scroll.drive.mjs`). */
const long = process.env.STANDIN_LONG ?? null
/* `STANDIN_NOTICES=1`: this one's server tells conversations how what they asked for came out, and takes that back, as a
   work queue does: `POST /standin/ask { method, params }` is asked of the host (`behaviour/features/notices.feature`). */
const notices = process.env.STANDIN_NOTICES === '1'
/* `STANDIN_DELIVERS=1`: this one hands messages to its conversations (`agent.delivery`): the host's knocks are kept, read at
   `GET /standin/knocks`, and what a conversation is then typed is the scenario's to ask (`behaviour/steps/parentWakes.ts`). */
const delivers = process.env.STANDIN_DELIVERS === '1'
const knocks: { sessions?: string[] }[] = []
/* `STANDIN_SHOWS_PAGES=1`: this one shows web pages (`reacts: ['address']`), as a browser module does: an agent's
   `open_address` is handed to it (`behaviour/features/web.feature`). */
const showsPages = process.env.STANDIN_SHOWS_PAGES === '1'
/* `STANDIN_SETTINGS=1`: this one declares one setting only the person may change, and answers its settings door
   (protocol 2.15.0) from memory, asking the host about a person's pass (`behaviour/features/module-extras.feature`). */
const SETTINGS: SettingField[] = process.env.STANDIN_SETTINGS === '1'
  ? [{ key: 'greeting', label: 'Greeting', description: `What ${name} says first.`, type: 'string', default: 'Hello', scope: 'project', personOnly: true }]
  : []
const kept = new Map<string, Record<string, unknown>>()
const settings = settingsDoor({
  module: id,
  fields: SETTINGS,
  read: (project) => ({ values: kept.get(project ?? '') ?? {} }),
  write: (project, key, value) => {
    kept.set(project ?? '', { ...kept.get(project ?? ''), [key]: value })
    return null
  },
})
/* `STANDIN_ABOUT=1`: this one says how to use it (protocol 2.52.0). */
const about = process.env.STANDIN_ABOUT === '1'
/* `STANDIN_SKILLS=1`: this one offers one agent skill (protocol 2.5.0), and serves its text. */
const SKILL = process.env.STANDIN_SKILLS === '1' ? `${name.toLowerCase()}-notes` : null
const skillText = SKILL ? `---\nname: ${SKILL}\ndescription: How to keep notes with ${name}.\n---\n\nKeep one note per day with ${name}.\n` : ''
let served = 0
/* When this process started: a page's reads answered by a server started again are told apart by it. */
const born = Date.now()
const events = process.env.STANDIN_EVENTS ? (JSON.parse(process.env.STANDIN_EVENTS) as unknown[]) : null

const manifest = manifestSchema.parse({
  kind: MANIFEST_KIND,
  protocol: PROTOCOL,
  id,
  name,
  version: '0.1.0',
  dataVersion: 1,
  summary: `${name}, a stand-in with a field, a button and a list.`,
  tags: [],
  guidance: `This canvas has ${name} on it; it is a stand-in and does nothing.`,
  entry: '/app',
  modes: [{ id: id.split('.').pop()!, label: name, scope: 'epic' }],
  extensions: { emits: [], consumes: [] },
  reacts: showsPages ? ['address'] : [],
  partless: 'A stand-in for a test: it holds nothing of a part.',
  ...(shows ? { shows: ['agent-session'] } : {}),
  ...(events ? { events } : {}),
  ...(tasks || delivers
    ? {
        services: {
          ...(tasks ? { [AGENT_TASKS]: { name, program: name, start: '/api/standin/start', view: '/app?session={session}' } } : {}),
          ...(delivers ? { [AGENT_DELIVERY]: { name, program: name, deliver: '/api/standin/deliver', adopt: 'Type its place command in it.' } } : {}),
        },
      }
    : {}),
  ...(revealOver ? { reveal: 'over' } : {}),
  ...(about ? { help: { summary: `${name} keeps a greeting for each project.`, sections: [{ title: 'What it shows', points: [`The greeting ${name} says first.`] }] } } : {}),
  declares: {
    ...(SETTINGS.length ? { settings: SETTINGS } : {}),
    ...(SKILL ? { skills: [{ name: SKILL, summary: `How to keep notes with ${name}.`, version: '1' }] } : {}),
    protocol: `>=${PROTOCOL} <${PROTOCOL + 1}`,
    uses: [...(trafficHost ? ['traffic:read'] : []), ...(activity || pendingTasks ? ['activity:report'] : []), ...(jump ? ['view:navigate'] : []), ...(inbox ? ['inbox:person'] : []), ...(starts ? ['services:call'] : []), ...(messages || notices ? ['agents:message'] : []), ...(reads ? ['epics:read', 'steps:read', 'spaces:read', 'activity:report'] : [])],
    storage: true,
    prompt: false,
    ...(agentSessions ? { agentSessions: { loadsSkills: false } } : {}),
    ...(jump ? { navigates: ['project', 'show'] } : {}),
  },
  health: '/healthz',
})

const built = await Bun.build({ entrypoints: [`${import.meta.dir}/page.ts`], target: 'browser', minify: true })
if (!built.success) throw new Error(built.logs.join('\n'))
const script = await built.outputs[0]!.text()
const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')

const page = `<!doctype html><html><head><meta charset="utf-8"><title>${name}</title>
<style>
  /* The module template's own colours (the protocol's template/src/index.css),
     so a switch is measured against what a module looks like. */
  :root { color-scheme: light } html.dark { color-scheme: dark }
  body { margin: 0; font: 13px system-ui; background: oklch(1 0 0); color: oklch(0.145 0 0) }
  html.dark body { background: oklch(0.145 0 0); color: oklch(0.985 0 0) }
  #list { height: 120px; overflow: auto; border: 1px solid GrayText; margin: 6px }
  #list div { height: 24px }
  ${long === 'list' ? '#list { position: fixed; inset: 0; height: auto; margin: 0 }' : long === 'page' ? '#list { height: auto; overflow: visible }' : ''}
</style></head><body>
<div style="padding:6px"><input id="field" placeholder="type here" autocomplete="off"> <button id="press">press</button>
<span id="pressed">0</span> <span id="greeted">not greeted</span>${jump ? ' <button id="jump">jump</button> <span id="jumped"></span>' : ''}${activity ? ' <button id="report">report</button>' : ''}${starts ? ' <button id="start">start</button> <span id="asked"></span>' : ''}${inbox ? ' <span id="inbox"></span>' : ''}${cover ? ' <span id="standing">up</span> <span id="served">0</span> <span id="cover"></span>' : ''}</div>
<div id="told" style="font:600 22px system-ui;padding:2px 6px">…</div>
${revealOver
  ? `<div id="screen" style="position:fixed;inset:0;overflow:hidden;font:12px ui-monospace,monospace;line-height:16px"><div id="lines" style="position:absolute;left:0;right:0;bottom:0;padding:0 6px">${Array.from({ length: 80 }, (_, i) => `<div>$ line ${i}</div>`).join('')}<div id="last">$ the prompt line_</div></div></div>`
  : `<div id="list">${Array.from({ length: 60 }, (_, i) => `<div>row ${i}</div>`).join('')}</div>`}
<script>window.__standin = { id: ${json(id)}, origins: ${json(origins.split(' '))}, jump: ${json(jump)}, activity: ${json(activity)}, footer: ${json(footer)}, filters: ${json(filters)}, over: ${json(revealOver)}, inbox: ${json(inbox)}, starts: ${json(starts)}, reads: ${json(reads)}, agentAfter: ${json(agentAfter)}, cover: ${json(cover)} }</script>
<script type="module">${script}</script></body></html>`

/*
 * The records this stand-in keeps for the place tokens it issued, as an agent module keeps its conversations' records
 * (`RECORDED_PLACE_PATH`, protocol 2.4.0): set by the behaviour harness (`POST /standin/record`), read by the host.
 */
const records = new Map<string, { conversation: string; epic: string | null; parts: string[]; kehikko: string | null; space?: string[] | null }>()

/* Recovery scenario only. Announce the listener, then register again during the first
   manifest response and break that response. Time the next request at the server. */
const registerDuringRead = process.argv[6] === '--interrupt-manifest' ? process.argv[7] : undefined
let droppedAt: number | undefined
const register = () => {
  if (registerDuringRead) writeFileSync(registerDuringRead, readFileSync(registerDuringRead))
}
Bun.serve({
  port,
  hostname: '127.0.0.1',
  fetch(request) {
    const url = new URL(request.url)
    const { pathname } = url
    if (pathname === WELL_KNOWN && registerDuringRead) {
      if (droppedAt === undefined) {
        droppedAt = 0
        return new Response(new ReadableStream({
          async start(controller) {
            controller.enqueue(new TextEncoder().encode('{'))
            await Bun.sleep(70)
            register()
            await Bun.sleep(100)
            droppedAt = performance.now()
            controller.error(new Error('interrupted manifest'))
          },
        }))
      }
      if (droppedAt > 0) {
        writeFileSync(registerDuringRead + '.elapsed', String(performance.now() - droppedAt))
        droppedAt = 0
      }
    }
    if (pathname === WELL_KNOWN) return Response.json(manifest)
    const pass = serverPassReply(request.method, pathname, url.searchParams)
    if (pass) return Response.json(pass.body, { status: pass.status })
    if (trafficHost && pathname === '/traffic') {
      const since = Number(url.searchParams.get('since')) || 0
      const sample = url.searchParams.get('sample') === '1'
      return askHost('traffic.read', { since, limit: 5000, ...(sample ? { sample: true } : {}) }, { module: id, env: { KEHIKOT_ORIGINS: trafficHost, ...(process.env.KEHIKOT_LAUNCH_SECRET ? { KEHIKOT_LAUNCH_SECRET: process.env.KEHIKOT_LAUNCH_SECRET } : {}) } }).then((read) =>
        Response.json(read, { status: read.ok ? 200 : 502 }),
      )
    }
    if (starts && pathname === '/ask-start') {
      const body = { ...starts, title: url.searchParams.get('title') ?? 'Asked by a conversation' }
      return callService('agent.tasks', 'start', body, { module: id, token: url.searchParams.get('token') ?? '', env: { KEHIKOT_HOST: process.env.KEHIKOT_HOST, KEHIKOT_ORIGINS: origins } }).then((said) => Response.json(said))
    }
    if (pathname === '/api/kehikot/place') return Response.json({ ok: true, place: records.get(url.searchParams.get('kehikot-place') ?? '') ?? null })
    if (pathname === '/standin/record' && request.method === 'POST')
      return request.json().then((said: { token: string; place: typeof records extends Map<string, infer P> ? P : never }) => {
        records.set(said.token, said.place)
        return Response.json({ ok: true })
      })
    if (delivers && pathname === '/standin/knocks') return Response.json(knocks)
    if (delivers && pathname === '/api/standin/deliver' && request.method === 'POST')
      return request.json().then((said: { sessions?: string[] }) => {
        knocks.push(said)
        return Response.json({ outcome: 'none', delivered: 0 })
      })
    if ((notices || pendingTasks) && pathname === '/standin/ask' && request.method === 'POST')
      return request.json().then(async (said: { method: 'messages.notify' | 'messages.withdraw' | 'tasks.report'; params: never }) => Response.json(await askHost(said.method, said.params, { module: id, env: { ...process.env, KEHIKOT_ORIGINS: origins } })))
    if (SETTINGS.length && pathname === SETTINGS_PATH)
      return (request.method === 'POST' ? request.json().catch(() => null) : Promise.resolve(null)).then(async (body) => {
        const said = await settings(request.method, pathname, url.searchParams, body, null)
        return Response.json(said!.body, { status: said!.status })
      })
    if (SKILL && pathname === skillPath(SKILL)) return new Response(skillText, { headers: { 'content-type': 'text/markdown; charset=utf-8' } })
    if (tasks && pathname === '/api/standin/start') return Response.json({ outcome: 'started', session: `${name.toLowerCase()}-run-${(runs += 1)}`, ...(pendingTasks ? { pending: true } : {}) })
    if (pathname === '/healthz') return new Response('ok')
    if (cover && pathname === '/api/served') return Response.json({ served: (served += 1), born })
    /* Its MCP door, enough to say who answered: a door call reached this process (`module-door-restart.test.ts`). */
    if (pathname === '/mcp' && request.method === 'POST')
      return request.json().then((call: { id?: unknown; method?: unknown }) =>
        Response.json({ jsonrpc: '2.0', id: call.id ?? null, result: { module: id, pid: process.pid, ...(call.method === 'tools/list' ? { tools: [{ name: 'ping', inputSchema: { type: 'object' } }] } : {}) } }),
      )
    if (pathname === '/app') return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    return new Response('not here', { status: 404 })
  },
})
console.log(`${id} answers on ${port}`)

register()
