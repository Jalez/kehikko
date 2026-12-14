/*
 * What the connection sampler (`server/base/trafficProcesses.ts`) costs while a Monitor is open,
 * with the real programs, against the real process tree of a running host: its modules (the host's
 * children, each leading its own group) are the roots, as the host's own `roots()` gives them.
 *
 * Monitor's page reads `traffic.read` with `sample: true` every second; this asks `want()` as often,
 * for DURATION seconds, and prints per minute:
 *
 *  - looks (ticks) the sampler took,
 *  - programs it started (spawns),
 *  - CPU those programs used (children), and this process's own CPU (the host's share: spawning,
 *    reading and parsing),
 *  - bytes of program output parsed per look.
 *
 *     HOST=$(pgrep -x kehikko-host) bun dev/perf/sampler-bench.ts
 *     HOST=<pid> DURATION=120 bun dev/perf/sampler-bench.ts
 *     HOST=<pid> IMPL=../../server/base/trafficProcesses.before.ts bun dev/perf/sampler-bench.ts
 *       (with `git show origin/main:server/base/trafficProcesses.ts > server/base/trafficProcesses.before.ts`)
 */
import { TrafficRecord } from '../../server/base/traffic.ts'
import type { Root } from '../../server/base/callers.ts'

/* IMPL=<path from this file> measures another copy of the sampler (an older one, for a before/after). */
const { ProcessSampler } = (await import(process.env.IMPL ?? '../../server/base/trafficProcesses.ts')) as typeof import('../../server/base/trafficProcesses.ts')

const HOST = Number(process.env.HOST)
if (!Number.isInteger(HOST) || HOST <= 0) throw new Error('HOST=<the pid of a running host> is required')
const DURATION = Number(process.env.DURATION ?? 60)

let spawns = 0
let bytes = 0
let childMicros = 0
const byProgram = new Map<string, number>()

async function run(argv: string[], how: { printed?: boolean } = {}): Promise<string | null> {
  spawns++
  byProgram.set(argv[0]!, (byProgram.get(argv[0]!) ?? 0) + 1)
  try {
    const child = Bun.spawn(argv, { stdout: 'pipe', stderr: 'ignore', stdin: 'ignore' })
    const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
    const used = child.resourceUsage()
    if (used) childMicros += Number(used.cpuTime.user) + Number(used.cpuTime.system)
    bytes += text.length
    return code === 0 || (how.printed && text) ? text : null
  } catch {
    return null
  }
}

/** The host's modules: its children, each the leader of its own group. */
async function roots(): Promise<Root[]> {
  const child = Bun.spawn(['pgrep', '-P', String(HOST)], { stdout: 'pipe' })
  const text = await new Response(child.stdout).text()
  return text
    .split('\n')
    .filter(Boolean)
    .map((pid, at) => ({ module: `module-${at}`, pid: Number(pid), group: true }))
}
const fixed = await roots()

const record = new TrafficRecord()
const sampler = new ProcessSampler({ record, self: HOST, roots: async () => fixed, run, name: async () => null })

/* Count looks by watching `last.at` change. */
let looks = 0
let lastAt: number | null = null

const before = process.cpuUsage()
const started = Date.now()
while (Date.now() - started < DURATION * 1000) {
  sampler.want()
  const at = sampler.last.at
  if (at !== null && at !== lastAt) {
    looks++
    lastAt = at
  }
  await Bun.sleep(1000)
}
sampler.stop()
const own = process.cpuUsage(before)
const minutes = (Date.now() - started) / 60_000
const last = sampler.last

const per = (n: number) => (n / minutes).toFixed(1)
console.log(`host ${HOST}, ${fixed.length} module roots, ${DURATION} s`)
console.log(`looks/min            ${per(looks)}`)
console.log(`spawns/min           ${per(spawns)}  (${[...byProgram].map(([p, n]) => `${p} ${n}`).join(', ')})`)
console.log(`children CPU ms/min  ${per(childMicros / 1000)}`)
console.log(`own CPU ms/min       ${per((own.user + own.system) / 1000)}`)
console.log(`total CPU ms/min     ${per(childMicros / 1000 + (own.user + own.system) / 1000)}`)
console.log(`bytes parsed/look    ${looks ? Math.round(bytes / looks) : 0}`)
console.log(`last look: bytes=${last.bytes} connections=${last.connections.length} why=${JSON.stringify(last.why)}`)
process.exit(0)
