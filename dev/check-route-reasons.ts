/**
 * `bun dev/check-route-reasons.ts` (a step of `bun run verify`): every route this host answers is filed under a reason
 * in its record of traffic (`routeReason`, `server/base/routeReasons.ts`), which Monitor reads and the cold-start drives
 * hold to "no row without a reason". A route with none is "no reason given" in the person's Monitor.
 *
 * Every route of every desk's table (`ROUTE_TABLES`), and every `/host/…` path the server's code spells, has one.
 * The tables are read, not only the spelled paths: `/host/press-pass` is the protocol's constant, spelled nowhere here,
 * and went without a reason until `dev/cold-start-page.drive.mjs` ran in CI again (Jalez/kehikko#1120).
 *
 * Replaces `traffic-reasons.test.ts`, deleted with the unit tests (Jalez/kehikko#1092).
 */
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { report } from './ratchet.ts'

const HOST = join(import.meta.dir, '..')

/* The route tables are imported with the desks that declare them, which resolve machine-level locations: under a
   scratch home here, as in the test suite (`test/setup.ts`). */
const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-route-reasons-')))
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }))
process.env.HOME = SCRATCH
process.env.KEHIKOT_FRAME_DB = join(SCRATCH, 'frame.sqlite')
process.env.KEHIKOT_MODULES_DIR = join(SCRATCH, 'modules')
process.env.CLAUDE_CONFIG = join(SCRATCH, 'claude.json')
process.env.KEHIKOT_OFFICIAL_LIST = 'off'
process.env.KEHIKOT_UPDATE_FEED = 'off'
process.env.KEHIKOT_APP_PROTOCOLS = 'off'

const { ROUTE_TABLES } = await import('../server/routeTables.ts')
const { routeReason } = await import('../server/base/routeReasons.ts')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : /\.ts$/.test(name) ? [path] : []
  })
}

const routes = new Map<string, string>()
for (const [table, specs] of Object.entries(ROUTE_TABLES)) {
  for (const spec of Object.values(specs)) if (spec.path.startsWith('/host')) routes.set(spec.path, `${table} (${spec.method})`)
}
for (const path of files(join(HOST, 'server'))) {
  /* Without block comments: a path a comment mentions is not a route. */
  const code = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const match of code.matchAll(/'(\/host\/[a-z][a-z/-]*[a-z])'/g)) if (!routes.has(match[1]!)) routes.set(match[1]!, path.slice(HOST.length + 1))
}

const said = [...routes].filter(([path]) => routeReason(path) === null).map(([path, where]) => `${path} (${where}) has no reason: add it to ROUTE_REASONS, or Monitor files every request to it as "no reason given".`)
process.exit(report('server/base/routeReasons.ts', said, `server/base/routeReasons.ts: every one of ${routes.size} routes has a reason.`))
