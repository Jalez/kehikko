/**
 * `bun dev/check-host-shape.ts` (a step of `bun run verify`): three things about how the host is built that nothing in
 * its behaviour shows until they cost something.
 *
 * - Every route `server.ts` answers goes through `answerLogged`, under a reason (`because`), and nothing hands Bun a
 *   bare 500: a route that throws is logged and answered with its reason.
 * - No server code replaces the global timers (`globalThis.setInterval = …`): a CPU profile already names a timer's
 *   callback by its stack, and a wrapper would put itself on every stack instead.
 * - zod's methods are bound on first use (`patches/zod@3.25.76.patch`, `patchedDependencies`): unpatched, zod binds
 *   ~25 functions onto every schema, about 107,000 functions and 12 MB of heap for the protocol's schemas, in the
 *   host and every module. A lockfile change that drops the patch would bring them back without a word.
 *
 * Replaces `route-failure.test.ts:56`, `perf-recorder.test.ts:365` and `zod-lazy-bind.test.ts`, deleted with the
 * unit tests (Jalez/kehikko#1092).
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { heapStats } from 'bun:jsc'
import { z } from 'zod'

import { report } from './ratchet.ts'

const HOST = join(import.meta.dir, '..')
const said: string[] = []

const server = readFileSync(join(HOST, 'server', 'server.ts'), 'utf8')
if (!/answerLogged\(request\.method, path, \(\) => because\(/.test(server)) said.push('server/server.ts does not answer its routes through answerLogged(request.method, path, () => because(…)): a route that throws is neither logged nor answered with its reason.')
if (server.includes('new Response(null, { status: 500 })')) said.push('server/server.ts hands Bun a bare 500.')

const wraps = /globalThis\.(setInterval|clearInterval|setTimeout|clearTimeout)\s*=[^=]/
for (const file of readdirSync(join(HOST, 'server'), { recursive: true, encoding: 'utf8' })) {
  if (file.endsWith('.ts') && wraps.test(readFileSync(join(HOST, 'server', file), 'utf8'))) said.push(`server/${file} replaces a global timer: the CPU profile would name the wrapper, not the timer's callback.`)
}

const pkg = JSON.parse(readFileSync(join(HOST, 'package.json'), 'utf8')) as { dependencies: Record<string, string>; patchedDependencies?: Record<string, string> }
const zodPatch = Object.entries(pkg.patchedDependencies ?? {}).find(([name]) => name.startsWith('zod@'))
if (!zodPatch) said.push('package.json patches zod no longer (patchedDependencies): every schema binds its methods again.')
else if (zodPatch[0] !== `zod@${pkg.dependencies.zod?.replace(/^[\^~]/, '')}`) said.push(`The zod patch is for ${zodPatch[0]}, and package.json asks for zod ${pkg.dependencies.zod}.`)
const functions = () => {
  Bun.gc(true)
  return (heapStats().objectTypeCounts as Record<string, number>).Function ?? 0
}
const before = functions()
const kept = Array.from({ length: 1000 }, () => z.object({ a: z.string().optional(), b: z.number() }))
const made = functions() - before
/* Unpatched: ~25 per schema, four schemas each, so ~100,000. Patched: the few an object's shape holds. */
if (made >= 10_000) said.push(`1000 zod objects made ${made} functions: the patch that binds zod's methods on first use is not in node_modules (bun install with patches/zod@3.25.76.patch).`)
const { parse } = z.object({ a: z.string() })
if (JSON.stringify(parse({ a: 'x' })) !== '{"a":"x"}') said.push('A method read off a zod schema does not work on its own.')

process.exit(report('server/server.ts', said, `The host's shape holds: routes through answerLogged, no timer wrapped, zod's methods bound on first use (${made} functions for ${kept.length} schemas).`))
