/*
 * Repro for Jalez/kehikko#801: the desktop shell's real front (front.rs, compiled), the host from a
 * worktree behind it on a scratch machine directory, and N MCP sessions that act like Claude Code:
 * initialize, open GET /mcp, tools/list. Then the host is restarted under them (front down, SIGTERM,
 * new host, front up) and each session reconnects at once, as Claude Code does after its stream drops.
 *
 *   RESTARTS=5 bun harness.ts <host checkout> <front binary> [sessions]
 *
 * tools/list is tried as Claude Code 2.1.346 tries it (its logs: "tools/list failed (ECONNRESET…); retrying in
 * 250ms", then 500ms, then "Failed to fetch tools"): three times, and a session that fails all three has lost its
 * tools until somebody types /mcp reconnect.
 */
import { spawn, type Subprocess } from 'bun'
import { mkdtempSync, mkdirSync, openSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [hostDir, frontBin, n = '40'] = process.argv.slice(2)
const SESSIONS = Number(n)
const root = mkdtempSync(join(tmpdir(), 'k801-'))
const at = (p: string) => join(root, p)
mkdirSync(at('home'), { recursive: true })
mkdirSync(at('project-a'), { recursive: true })

const free = async (): Promise<number> => {
  const s = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const p = s.port
  s.stop(true)
  return p
}
const PUBLIC = 22000 + Math.floor(Math.random() * 9000)
const sock = at('front.sock')

const front = spawn([frontBin, String(PUBLIC), sock], { stdin: 'pipe', stderr: 'inherit' })
const tell = (line: string) => { front.stdin.write(line + '\n'); front.stdin.flush() }

const env: Record<string, string> = {
  PATH: process.env.PATH ?? '',
  HOME: at('home'),
  PORT: String(PUBLIC),
  HOST_PORT: String(PUBLIC),
  KEHIKOT_ORIGIN: `http://127.0.0.1:${PUBLIC + 1}`,
  KEHIKOT_ORIGINS: `http://127.0.0.1:${PUBLIC + 1}`,
  KEHIKOT_FRAME_DB: at('frame.sqlite'),
  KEHIKOT_MODULES_DIR: at('modules'),
  KEHIKOT_VERSIONS_DIR: at('versions'),
  KEHIKOT_INSTALLS_DIR: at('installed'),
  KEHIKOT_OFFICIAL_CACHE: at('official-modules.json'),
  KEHIKOT_LOGS_DIR: at('logs'),
  KEHIKOT_OFFICIAL_LIST: 'off', KEHIKOT_LAUNCH_REQUIRE: '0' /* its requests carry no launch: the carry phase, as before it was required */,
  KEHIKOT_SEED_PROJECT: at('project-a'),
  KEHIKOT_ONBOARDING: 'off',
  KEHIKKO_FRONT_RECORDS: sock,
  CLAUDE_CONFIG: at('home/.claude.json'),
}

let host: Subprocess | null = null
let generation = 0
async function startHost(): Promise<void> {
  generation += 1
  const listen = await free()
  const out = openSync(at(`host-${generation}.log`), 'w')
  host = spawn(['bun', 'run', 'server/server.ts'], { cwd: hostDir, env: { ...env, KEHIKKO_LISTEN_PORT: String(listen) }, stdout: out, stderr: out })
  const until = Date.now() + 60_000
  while (Date.now() < until) {
    try {
      const r = await fetch(`http://127.0.0.1:${listen}/host/health`, { headers: { host: `127.0.0.1:${PUBLIC}` } })
      if (r.ok) break
    } catch {}
    await Bun.sleep(50)
  }
  if (Date.now() >= until) throw new Error('host never healthy')
  tell(`up ${listen}`)
  console.log(`host ${generation} up on ${listen} (public ${PUBLIC})`)
}
async function stopHost(): Promise<void> {
  tell('down')
  host?.kill('SIGTERM')
  await host?.exited
}

const URL_ = `http://127.0.0.1:${PUBLIC}/mcp`
const events: string[] = []
const say = (s: string) => { events.push(`${(performance.now() / 1000).toFixed(3)} ${s}`) }

let KEEP = true
async function post(session: string | null, body: unknown): Promise<{ status: number; session: string | null; text: string }> {
  const r = await fetch(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session } : {}), 'mcp-protocol-version': '2025-06-18' },
    body: JSON.stringify(body), keepalive: KEEP,
  })
  return { status: r.status, session: r.headers.get('mcp-session-id'), text: await r.text() }
}

interface Client { id: number; session: string | null; tools: number; failures: string[]; stream: AbortController | null }
const clients: Client[] = Array.from({ length: SESSIONS }, (_, id) => ({ id, session: null, tools: -1, failures: [], stream: null }))

async function connect(c: Client): Promise<void> {
  try {
    const init = await post(null, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: 'repro' } } })
    if (init.status !== 200) throw new Error(`initialize ${init.status} ${init.text.slice(0, 120)}`)
    c.session = init.session
    await post(c.session, { jsonrpc: '2.0', method: 'notifications/initialized' })
    /* The stream, as the SDK opens it: in the background. */
    const ctl = new AbortController()
    c.stream = ctl
    fetch(URL_, { headers: { accept: 'text/event-stream', ...(c.session ? { 'mcp-session-id': c.session } : {}) }, signal: ctl.signal })
      .then(async (r) => { for await (const _ of r.body ?? []) {} })
      .catch((e) => { if (!ctl.signal.aborted) say(`client ${c.id} stream: ${e.code ?? e.message}`) })
    let list: Awaited<ReturnType<typeof post>> | null = null
    for (const wait of [250, 500, -1]) {
      try {
        list = await post(c.session, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
        break
      } catch (e) {
        if (wait < 0) throw e
        await Bun.sleep(wait)
      }
    }
    if (!list) throw new Error('tools/list: no answer')
    if (list.status !== 200) throw new Error(`tools/list ${list.status} ${list.text.slice(0, 120)}`)
    const m = /\{"jsonrpc".*\}/.exec(list.text)
    c.tools = (JSON.parse(m ? m[0] : list.text).result?.tools ?? []).length
  } catch (e) {
    const what = (e as { code?: string }).code ?? (e as Error).message
    c.failures.push(what)
    say(`client ${c.id}: ${what}`)
    c.tools = 0
  }
}

await startHost()
await Promise.all(clients.map(connect))
console.log(`before: ${clients.filter((c) => c.tools > 0).length}/${SESSIONS} have tools`)

const RESTARTS = Number(process.env.RESTARTS ?? 1)
const lostPer: number[] = []
for (let r = 1; r <= RESTARTS; r++) {
  /* The restart. Clients notice their streams drop and reconnect at once, all together. */
  for (const c of clients) c.stream?.abort()
  await stopHost()
  if (process.env.NOKEEP) KEEP = false
  const reconnecting = Promise.all(clients.map(async (c) => { c.tools = -1; c.failures = []; await connect(c) }))
  await Bun.sleep(300)
  await startHost()
  await reconnecting
  const lost = clients.filter((c) => c.tools <= 0)
  lostPer.push(lost.length)
  console.log(`restart ${r}: ${SESSIONS - lost.length}/${SESSIONS} have tools; ${lost.length} lost them`)
  /* A session that lost them gets them back the way the person does it, so the next restart starts whole. */
  await Promise.all(lost.map(connect))
}
const lostTotal = lostPer.reduce((a, b) => a + b, 0)
console.log(`over ${RESTARTS} restarts: ${lostTotal} session losses (${lostPer.join(', ')})`)
for (const e of events.slice(0, 10)) console.log(e)
await stopHost()
front.kill()
console.log(`logs in ${root}`)
process.exit(lostTotal ? 1 : 0)
