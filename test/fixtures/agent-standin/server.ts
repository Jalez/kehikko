/**
 * A stand-in agent module for `dev/adopt.drive.mjs`: it provides `agent.tasks` (protocol 2.88.0, 2.99.0)
 * and starts no program. `start` accepts at once and reports after `STANDIN_BOOT_MS`
 * (`STANDIN_FAILS=<why>`: that it could not), and keeps every start it was given at `GET /seen`.
 * Its view (`/app?session=…`) says which conversation it is; its ordinary page lists the conversations
 * filed at the place the host tells it, as an agent module does.
 *
 *     bun test/fixtures/agent-standin/server.ts <id> <name> [<port> <host origins, space-separated>]
 */
import { MANIFEST_KIND, PLACE_PARAM, PROTOCOL, RECORDED_PLACE_PATH, WELL_KNOWN, agentTaskStartParams, manifestSchema } from 'kehikot-module-protocol'
import { acceptTask, serverPassReply, vouchHost } from 'kehikot-module-protocol/serve'

const [id, name, portText = process.env.PORT, origins = process.env.KEHIKOT_ORIGINS] = process.argv.slice(2)
if (!id || !name || !portText || !origins) throw new Error('usage: server.ts <id> <name> <port> <origins>')
const env = { ...process.env, KEHIKOT_ORIGINS: origins }
const bootMs = Number(process.env.STANDIN_BOOT_MS ?? 400)
const fails = process.env.STANDIN_FAILS ?? null
/* How long its own page waits for `/seen?page`: a request of the page's is then out whenever the page goes away. */
const pageMs = Number(process.env.STANDIN_PAGE_MS ?? 0)

const manifest = manifestSchema.parse({
  kind: MANIFEST_KIND,
  protocol: PROTOCOL,
  id,
  name,
  version: '0.1.0',
  dataVersion: 1,
  summary: `${name}, a stand-in agent.`,
  tags: ['agents'],
  guidance: `This canvas has ${name} on it; it is a stand-in and does nothing.`,
  entry: '/app',
  modes: [{ id: id.split('.').pop()!, label: name, scope: 'epic' }],
  extensions: { emits: [], consumes: [] },
  reacts: ['parts'],
  declares: {
    protocol: `>=${PROTOCOL} <${PROTOCOL + 1}`,
    uses: ['activity:report'],
    agentSessions: { loadsSkills: true, installsSkills: true },
    storage: true,
    prompt: false,
  },
  services: { 'agent.tasks': { name, program: `${name} CLI`, start: '/api/tasks/start', view: '/app?session={session}' } },
  health: '/healthz',
})

interface Started {
  project: string
  place: { epic: string | null; parts: string[]; kehikko: string | null } | null
  title: string
  brief: string
  session: string
  conversation: string | null
  asker?: { module: string; session?: string }
}
const started: Started[] = []
/* The conversations a drive says this one keeps, by their place tokens: what it answers the host about one. */
const records = new Map<string, Record<string, unknown>>()

const built = await Bun.build({ entrypoints: [`${import.meta.dir}/page.ts`], target: 'browser', minify: true })
if (!built.success) throw new Error(built.logs.join('\n'))
const script = await built.outputs[0]!.text()
const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c')
const page = `<!doctype html><html><head><meta charset="utf-8"><title>${name}</title>
<style>:root{color-scheme:light}html.dark{color-scheme:dark}body{margin:0;padding:8px;font:13px ui-monospace,monospace;background:#fff;color:#111}html.dark body{background:#111;color:#eee}</style></head>
<body><div id="said">…</div><script>window.__agent=${json({ id, name, origins: origins.split(' ') })}</script><script type="module">${script}</script></body></html>`

Bun.serve({
  port: Number(portText),
  hostname: '127.0.0.1',
  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === WELL_KNOWN) return Response.json(manifest)
    const pass = serverPassReply(request.method, url.pathname, url.searchParams)
    if (pass) return Response.json(pass.body, { status: pass.status })
    if (url.pathname === '/pid') return Response.json(process.pid)
    if (url.pathname === '/healthz') return new Response('ok')
    if (url.pathname === '/seen') {
      if (url.searchParams.has('page')) await Bun.sleep(pageMs)
      return Response.json(started)
    }
    if (url.pathname === '/record' && request.method === 'POST') {
      const { token, place } = (await request.json()) as { token: string; place: Record<string, unknown> }
      records.set(token, place)
      return Response.json({ ok: true })
    }
    if (url.pathname === RECORDED_PLACE_PATH) return Response.json({ ok: true, place: records.get(url.searchParams.get(PLACE_PARAM) ?? '') ?? null })
    if (url.pathname === '/app') return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } })
    if (url.pathname === '/api/tasks/start' && request.method === 'POST') {
      const vouched = await vouchHost(request.headers, { env })
      if (!vouched.ok) return Response.json({ ok: false, error: vouched.why }, { status: 403 })
      const asked = agentTaskStartParams.safeParse(await request.json())
      if (!asked.success) return Response.json({ ok: false, error: 'not a task' }, { status: 400 })
      const one: Started = { ...asked.data, session: crypto.randomUUID(), conversation: null }
      started.push(one)
      return Response.json(
        acceptTask(
          one.session,
          async () => {
            await Bun.sleep(bootMs)
            if (fails) return { ok: false, why: fails }
            one.conversation = crypto.randomUUID()
            return { ok: true, conversation: one.conversation }
          },
          { module: id, env, log: (line) => console.log(line) },
        ),
      )
    }
    return new Response('not here', { status: 404 })
  },
})
console.log(`${id} answers on ${portText}`)
