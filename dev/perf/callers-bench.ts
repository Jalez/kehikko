/*
 * What naming a request's caller costs the host, with the real programs: a server on loopback whose
 * every request is looked up by `PeerLookup` (`server/base/callers.ts`), as the host's record of
 * traffic does, against the same requests not looked up. Two kinds of caller, as a person's machine
 * has them:
 *
 *  - a new program each time: `sh -c curl`, as a Claude Code hook calls a module's door (about 75 a
 *    minute on a working machine, Jalez/kehikko perf 2026-12-14),
 *  - one program on a new connection each time (a client that does not keep its connection).
 *
 * It prints the CPU time this process spent per lookup (its own, children not counted: the host's
 * share) and, with the PATH shims of the PR's method, how many programs each lookup ran.
 *
 *     bun dev/perf/callers-bench.ts            # N=40 of each
 *     N=80 GAP=250 bun dev/perf/callers-bench.ts
 */
import { PeerLookup } from '../../server/base/callers.ts'

const N = Number(process.env.N ?? 40)
const GAP = Number(process.env.GAP ?? 500)
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

let look = false
let lookup: PeerLookup | null = null
const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request, srv) {
    const client = srv.requestIP(request)
    if (look && client && lookup) await lookup.find(client.port)
    return new Response('ok')
  },
})
lookup = new PeerLookup({ port: server.port, self: process.pid, started: () => [], unstarted: () => [] })
const url = `http://127.0.0.1:${server.port}/`

async function newProgram(): Promise<void> {
  const child = Bun.spawn(['/bin/sh', '-c', `curl -s -o /dev/null ${url}`], { stdout: 'ignore', stderr: 'ignore' })
  await child.exited
}
async function newConnection(): Promise<void> {
  await (await fetch(url, { keepalive: false })).text()
}

async function measure(what: () => Promise<void>, looked: boolean): Promise<number> {
  look = looked
  const before = process.cpuUsage()
  for (let i = 0; i < N; i++) {
    await what()
    await pause(GAP)
  }
  const used = process.cpuUsage(before)
  return (used.user + used.system) / 1000
}

const say = (line: string) => console.log(line)
say(`pid ${process.pid}, N=${N}, GAP=${GAP} ms`)
for (const [name, what] of [
  ['new program (sh -c curl)', newProgram],
  ['same program, new connection', newConnection],
] as const) {
  const plain = await measure(what, false)
  say(`mark ${name} from ${Math.floor(Date.now() / 1000)}`)
  const looked = await measure(what, true)
  say(`mark ${name} to ${Math.floor(Date.now() / 1000)}`)
  say(`${name}: ${((looked - plain) / N).toFixed(2)} ms CPU per lookup (${looked.toFixed(0)} ms looked up, ${plain.toFixed(0)} ms not)`)
}
server.stop(true)
process.exit(0)
