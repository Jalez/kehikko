/*
 * How long a program's call through a module's door (`POST /m/<id>/mcp`) and a module's `POST /host/place`
 * take on the host, and what they allocate: a scratch host (`dev/scratch-host.mjs`, nothing of the person's
 * machine read or written), its stand-in modules, and a performance recording (`/host/perf/record`) around a
 * burst of each, so the numbers are the recording's own per-route table and heap growth — the same as
 * `record_performance` reports in the app.
 *
 *     bun dev/perf/door-bench.mjs                  # 600 door calls, 60 places
 *     CALLS=1000 PLACES=100 bun dev/perf/door-bench.mjs
 *     CONFIG_KB=300 bun dev/perf/door-bench.mjs      # the size of the agent config every place reads (default 1024)
 *     OUT=/some/folder bun dev/perf/door-bench.mjs    # the recording's folder is copied there
 *     JSON=/some/file.json bun dev/perf/door-bench.mjs # the client's timings as numbers (what the scoreboard's gate reads)
 *
 * Run with bun, not node: node's fetch says `sec-fetch-mode`, and the door refuses a browser.
 * It also times each call from the client, and the stand-in's own door straight (no host), so the host's
 * share is the difference. The calls are read in ROUNDS (5) and the share is the fastest round's: on a shared
 * runner noise only ever adds time (one round read 2.3 to 5.4 ms over a day) and the first rounds warm the host up, while a slower door slows every round. Every process it starts is stopped by its pid.
 */
import { randomBytes } from 'node:crypto'
import { cpSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { bootHost, scratch, stop } from '../scratch-host.mjs'

const CALLS = Number(process.env.CALLS ?? 600)
const PLACES = Number(process.env.PLACES ?? 60)
const ROUNDS = Number(process.env.ROUNDS ?? 5)
/* The agent's config the host reads for every place (`agentKnowsRead`): a person's is hundreds of kB to megabytes. */
const CONFIG_KB = Number(process.env.CONFIG_KB ?? 1024)

/** A Claude Code config of about `kb` kB: projects with their history and servers, as a person's grows. */
function agentConfig(kb) {
  const projects = {}
  for (let i = 0; JSON.stringify(projects).length < kb * 1024; i += 1) {
    projects[`/Users/someone/project-${i}`] = {
      mcpServers: { [`server-${i}`]: { type: 'http', url: `http://127.0.0.1:${20000 + i}/mcp` } },
      history: Array.from({ length: 20 }, (_, n) => ({ display: `a prompt typed in project ${i}, number ${n}, of some length`.repeat(2) })),
    }
  }
  return JSON.stringify({ mcpServers: {}, projects })
}

const pct = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0
}
const line = (label, values) => `${label.padEnd(34)} n=${String(values.length).padStart(4)}  p50 ${pct(values, 50).toFixed(2)} ms  p95 ${pct(values, 95).toFixed(2)} ms  max ${Math.max(...values).toFixed(2)} ms`

try {
  await bootHost('door-bench', { before: ({ root }) => writeFileSync(join(root, 'home/.claude.json'), agentConfig(CONFIG_KB)) })
  const api = `http://127.0.0.1:${scratch.api}`
  const page = `http://127.0.0.1:${scratch.page}`
  const pageHeaders = { 'content-type': 'application/json', origin: page }
  const canvases = await (await fetch(`${api}/host/canvases`)).json()
  const project = canvases.projects[0]
  const canvas = canvases.canvases.find((one) => one.project === project.id)
  const module = 'kehikot.alpha'
  const port = scratch.modules.find((one) => one.id === module).port

  const place = async (token) => {
    const began = performance.now()
    const response = await fetch(`${api}/host/place`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ module, token, projectId: project.uid ?? project.id, project: project.path, kehikko: canvas.key, messages: true, notices: true }),
    })
    const body = await response.json()
    if (!body.ok) throw new Error(`POST /host/place: ${response.status} ${JSON.stringify(body)}`)
    return performance.now() - began
  }
  const token = randomBytes(24).toString('base64url')
  await place(token)

  let id = 0
  const call = async (url, method) => {
    const began = performance.now()
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params: method === 'tools/call' ? { name: 'noop', arguments: { n: id } } : {} }),
    })
    await response.text()
    if (!response.ok) throw new Error(`${url}: ${response.status}`)
    return performance.now() - began
  }
  const door = `${api}/m/${module}/mcp?kehikot-place=${token}`
  const straight = `http://127.0.0.1:${port}/mcp`
  /* Warm both paths, so a first-call cost is not in the window. */
  for (let i = 0; i < 30; i += 1) await call(door, 'tools/call'), await call(straight, 'tools/call')

  const recording = await (await fetch(`${api}/host/perf/record`, { method: 'POST', headers: pageHeaders, body: JSON.stringify({ seconds: 300 }) })).json()
  if (!recording.ok) throw new Error(`record: ${JSON.stringify(recording)}`)
  const doorMs = []
  const straightMs = []
  const placeMs = []
  for (let i = 0; i < CALLS; i += 1) {
    doorMs.push(await call(door, i % 10 === 0 ? 'tools/list' : 'tools/call'))
    straightMs.push(await call(straight, 'tools/call'))
    if (i % Math.max(1, Math.floor(CALLS / PLACES)) === 0) placeMs.push(await place(randomBytes(24).toString('base64url')))
  }
  await fetch(`${api}/host/perf/stop`, { method: 'POST', headers: pageHeaders })
  const saved = await (await fetch(`${api}/host/perf?wait=25000`, { headers: { origin: page } })).json()

  console.log(line('door, from the client', doorMs))
  console.log(line('stand-in straight, no host', straightMs))
  console.log(line('POST /host/place, from the client', placeMs))
  if (process.env.JSON) {
    const of = (values) => ({ n: values.length, p50: pct(values, 50), p95: pct(values, 95), max: Math.max(...values) })
    const timed = { door: of(doorMs), straight: of(straightMs), place: of(placeMs) }
    /* What the host adds to a door call: the door's p95 over the module's own, called straight. The fastest round's. */
    timed.rounds = Array.from({ length: ROUNDS }, (_, n) => {
      const mine = (values) => values.slice(Math.floor((n * CALLS) / ROUNDS), Math.floor(((n + 1) * CALLS) / ROUNDS))
      return Math.max(0, pct(mine(doorMs), 95) - pct(mine(straightMs), 95))
    })
    timed.hostShareP95 = Math.min(...timed.rounds)
    writeFileSync(process.env.JSON, JSON.stringify(timed, null, 2))
  }
  const summary = saved.summary ?? ''
  const pick = (title) => {
    const at = summary.indexOf(title)
    return at < 0 ? '' : summary.slice(at, summary.indexOf('\n\n', summary.indexOf('|', at)) >>> 0).trim()
  }
  console.log('\n' + pick('### By route'))
  console.log('\n' + pick('## Heap growth by route'))
  console.log('\n' + pick('## Host: top 30 functions by self time'))
  const out = process.env.OUT && saved.dir ? join(process.env.OUT, basename(saved.dir)) : null
  if (out) cpSync(saved.dir, out, { recursive: true })
  console.log(`\nrecording: ${out ?? saved.dir ?? saved.state}`)
} finally {
  stop()
}
