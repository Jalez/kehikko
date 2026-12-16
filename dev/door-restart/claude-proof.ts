/*
 * #801 with real Claude Code: SESSIONS headless sessions, each with DOORS doors on one origin (a Kehikot session has
 * ~20 on 4170), the desktop shell's real front (front.rs) holding that origin, the host from a checkout behind it.
 * Then an app relaunch as on 2026-12-14 08:58: the host is stopped, the shell itself exits and a new one takes the
 * port, a new host comes up behind it. Each session's own MCP logs say whether a door's tool list was lost, and each
 * session is then asked to call one tool on door0, which it can only do if it still holds door0's tools.
 *
 *   bun claude-proof.ts <host checkout> <front binary>
 */
import { spawn, type Subprocess } from 'bun'
import { mkdtempSync, mkdirSync, openSync, readdirSync, realpathSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const [hostDir, frontBin] = process.argv.slice(2)
const SESSIONS = Number(process.env.SESSIONS ?? 4)
const DOORS = Number(process.env.DOORS ?? 20)
const root = realpathSync(mkdtempSync(join(tmpdir(), 'k801-')))
const at = (p: string) => join(root, p)
mkdirSync(at('home'), { recursive: true })
mkdirSync(at('project-a'), { recursive: true })

const PUBLIC = 22000 + Math.floor(Math.random() * 9000)
const sock = at('front.sock')
let front: Subprocess<'pipe', 'inherit', 'inherit'>
const openFront = () => { front = spawn([frontBin, String(PUBLIC), sock], { stdin: 'pipe' }) }
const tell = (line: string) => { front.stdin.write(line + '\n'); front.stdin.flush() }

const env: Record<string, string> = {
  PATH: process.env.PATH ?? '', HOME: at('home'), PORT: String(PUBLIC), HOST_PORT: String(PUBLIC),
  KEHIKOT_ORIGIN: `http://127.0.0.1:${PUBLIC + 1}`, KEHIKOT_ORIGINS: `http://127.0.0.1:${PUBLIC + 1}`,
  KEHIKOT_FRAME_DB: at('frame.sqlite'), KEHIKOT_MODULES_DIR: at('modules'), KEHIKOT_VERSIONS_DIR: at('versions'),
  KEHIKOT_INSTALLS_DIR: at('installed'), KEHIKOT_OFFICIAL_CACHE: at('official-modules.json'), KEHIKOT_LOGS_DIR: at('logs'),
  KEHIKOT_OFFICIAL_LIST: 'off', KEHIKOT_SEED_PROJECT: at('project-a'), KEHIKOT_ONBOARDING: 'off',
  KEHIKKO_FRONT_RECORDS: sock, CLAUDE_CONFIG: at('home/.claude.json'),
}
const free = (): number => { const s = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } }); const p = s.port; s.stop(true); return p }

let host: Subprocess | null = null
let generation = 0
async function startHost(): Promise<void> {
  generation += 1
  const listen = free()
  const out = openSync(at(`host-${generation}.log`), 'w')
  host = spawn(['bun', 'run', 'server/server.ts'], { cwd: hostDir, env: { ...env, KEHIKKO_LISTEN_PORT: String(listen) }, stdout: out, stderr: out })
  const until = Date.now() + 60_000
  for (;;) {
    if (Date.now() > until) throw new Error('the host never answered')
    try { if ((await fetch(`http://127.0.0.1:${listen}/host/health`, { headers: { host: `127.0.0.1:${PUBLIC}` } })).ok) break } catch {}
    await Bun.sleep(50)
  }
  tell(`up ${listen}`)
}
async function stopHost(): Promise<void> { tell('down'); host?.kill('SIGTERM'); await host?.exited }

/* Modules the host starts when an agent uses their doors, each taking START_MS to come up (a real module compiles and
   reads its data first), as ~20 did when the host came back at 08:58. Door 0 is the host's own; the rest are theirs. */
const MODULES = Math.max(0, DOORS - 1)
const START_MS = Number(process.env.START_MS ?? 2000)
mkdirSync(at('modules'), { recursive: true })
const modulePorts: number[] = []
for (let m = 0; m < MODULES; m++) {
  const port = free()
  modulePorts.push(port)
  const dir = at(`mod-${m}`)
  mkdirSync(dir, { recursive: true })
  await Bun.write(join(dir, 'run.sh'), `#!/bin/sh\nsleep ${START_MS / 1000}\nexec bun ${join(import.meta.dir, 'mod.ts')} kehikot.fake${m} Fake${m} ${port} "http://127.0.0.1:${PUBLIC + 1}"\n`)
  Bun.spawnSync(['chmod', '+x', join(dir, 'run.sh')])
  await Bun.write(at(`modules/kehikot.fake${m}.json`), JSON.stringify({ url: `http://127.0.0.1:${port}`, dir }))
}
const doorUrl = (d: number) => (d === 0 ? `http://127.0.0.1:${PUBLIC}/mcp` : `http://127.0.0.1:${PUBLIC}/m/kehikot.fake${d - 1}/mcp`)

/* The sessions. */
const cache = join(homedir(), 'Library/Caches/claude-cli-nodejs')
const sessions = Array.from({ length: SESSIONS }, (_, i) => {
  const cwd = at(`session-${i}`)
  mkdirSync(cwd, { recursive: true })
  const servers: Record<string, unknown> = {}
  for (let d = 0; d < DOORS; d++) servers[`door${d}`] = { type: 'http', url: doorUrl(d) }
  return { i, cwd, cfg: join(cwd, 'mcp.json'), out: join(cwd, 'out.jsonl'), logs: join(cache, cwd.replace(/[^A-Za-z0-9]/g, '-')), servers, proc: null as Subprocess<'pipe', 'ignore', 'ignore'> | null }
})
const linesOf = async (dir: string): Promise<string[]> => {
  let text = ''
  try { for (const f of readdirSync(dir)) text += await Bun.file(join(dir, f)).text() } catch {}
  return text.split('\n').filter(Boolean).map((l) => { try { const d = JSON.parse(l); return String(d.debug ?? d.error ?? '') } catch { return '' } })
}
async function doorStates() {
  const tally: Record<string, number> = {}
  for (const s of sessions) for (let d = 0; d < DOORS; d++) {
    const lines = await linesOf(join(s.logs, `mcp-logs-door${d}`))
    const state = lines.some((l) => l.startsWith('Failed to fetch tools')) ? (d === 0 ? 'tools lost (host door)' : 'tools lost') : lines.some((l) => /Successfully connected/.test(l)) ? 'connected' : 'not connected'
    tally[state] = (tally[state] ?? 0) + 1
    const resets = lines.filter((l) => l.startsWith('tools/list failed')).length
    if (resets) tally['tools/list resets'] = (tally['tools/list resets'] ?? 0) + resets
    const re = lines.filter((l) => /reconnection successful/.test(l)).length
    if (re) tally['reconnected'] = (tally['reconnected'] ?? 0) + re
  }
  return tally
}

openFront()
await startHost()
for (const s of sessions) {
  await Bun.write(s.cfg, JSON.stringify({ mcpServers: s.servers }))
  /* Interactive, as the person's sessions run (its reconnect path differs from -p's), in a terminal of its own. */
  s.proc = spawn([join(import.meta.dir, 'claude.exp'), s.cfg], { cwd: s.cwd, stdin: 'pipe', stdout: Bun.file(s.out + '.tty'), stderr: 'ignore', env: { ...process.env, TERM: 'xterm-256color' } })
}
for (const until = Date.now() + 90_000; Date.now() < until; await Bun.sleep(500)) if (((await doorStates()).connected ?? 0) === SESSIONS * DOORS) break
console.log('before the relaunch:', JSON.stringify(await doorStates()))

/* The relaunch: the host is stopped, then the shell that holds the port exits and the new one takes it. */
await stopHost()
await Bun.sleep(Number(process.env.GAP ?? 2000))
front.kill('SIGKILL')
await front.exited
openFront()
await Bun.sleep(Number(process.env.DARK ?? 300))
await startHost()
await Bun.sleep(Number(process.env.SETTLE ?? 15_000))
console.log('after the relaunch: ', JSON.stringify(await doorStates()))

/* And then each session uses a door, as one at work does. */
const ask = { type: 'user', message: { role: 'user', content: 'Call the MCP tool read_notices of the server door0 once, with no arguments. If you have no such tool, do not search for it: reply with only NO-TOOL. Otherwise reply with only DONE.' } }
if (process.env.ASK) for (const s of sessions) { s.proc!.stdin.write(JSON.stringify(ask) + '\n'); s.proc!.stdin.flush() }
const said: string[] = []
for (const s of process.env.ASK ? sessions : []) {
  for (const until = Date.now() + 120_000; Date.now() < until; await Bun.sleep(1000)) {
    const out = await Bun.file(s.out).text().catch(() => '')
    const result = out.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((d) => d.type === 'result').at(-1)
    if (result) { said.push(String(result.result ?? '').trim()); break }
  }
}
console.log('each session, asked to use door0:', JSON.stringify(said))
for (const s of sessions) s.proc?.kill()
await stopHost()
front.kill()
const final = await doorStates()
const lost = (final['tools lost'] ?? 0) + (final['tools lost (host door)'] ?? 0)
console.log(`${lost} of ${SESSIONS * DOORS} doors lost their tools; logs in ${root} and ${cache}/${root.replace(/[^A-Za-z0-9]/g, '-')}-session-*`)
process.exit(lost || said.some((s) => !/DONE/.test(s)) ? 1 : 0)
