import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/*
 * Work the host does on a timer is filed with a reason, so Monitor can say what is polling and why.
 * Monitor's record showed 927 of 2,837 calls in five minutes "carried no reason" (Jalez/kehikko#384):
 * module pages polling through the proxy, manifests asked before each forward, sweeps started from
 * callbacks. A repeating timer in `server/` either runs its work under `because(...)` or is named here
 * with the one line that says why it calls nothing (no network, no program).
 */

const SERVER = join(import.meta.dir, '..', 'server')

/** Timers whose work calls nothing outside this process, each with why. Keyed `file: the call's first line`. */
const QUIET_TIMERS: Record<string, string> = {
  'server.ts: setInterval(() => watchOpenProjects(), 60_000).unref?.()': 'points file watchers at the open projects: no network, no program',
  'server.ts: setInterval(() => followMoved(), FOLLOW_SAFETY_MS).unref?.()': 'one stat per project; a moved one is relinked from its bookmark',
  'base/armedClock.ts: setInterval(run, ms)': 'runs what its owner hands it, which gives its own reason when it calls out (the hold) or calls nothing (which modules are quiet)',
  'base/loopStalls.ts: setInterval(() => this.tick(), this.#every)': 'measures how late it fires and logs a line when the loop was held, only while work runs: no network, no program, no disk',
  'moduleHost/supervisor.ts: setInterval(() => this.#rounds(), watch.everyMs)': "the watchdog, in the module host's own process: a message to each Worker over its port, no network, no program, no disk",
  'page/newsRoute.ts: setInterval(() => write(\': beat\\n\\n\'), NEWS_BEAT_MS) // kehikot-polling: allow a beat that only writes, so a follower notices a dead host':
    'writes a comment line into one open /host/news feed so its follower notices a dead host: no network, no program, no disk',
  'modules/doorStreams.ts: setInterval(() => this.#beatAll(), this.#beatMs)':
    'writes a keep-alive comment into the agents’ open door streams the host serves: no network, no program, no disk',
  'server.ts: setInterval(() => checkoutCare.sweep(), 6 * 60 * 60_000).unref?.()': 'stats the worktree folders this host made and reads the database and the tracker reading it holds: no network, no program',
}

const code = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : /\.ts$/.test(name) ? [path] : []
  })
}

/** Every `setInterval(` in the server: where, its first line, and its callback's text up to the interval. */
function timers(): Array<{ key: string; body: string }> {
  const out: Array<{ key: string; body: string }> = []
  for (const path of files(SERVER)) {
    const text = code(readFileSync(path, 'utf8'))
    for (let at = text.indexOf('setInterval('); at >= 0; at = text.indexOf('setInterval(', at + 1)) {
      /* The call's own text: up to the parenthesis that closes it. */
      let depth = 0
      let end = at + 'setInterval'.length
      for (; end < text.length; end += 1) {
        if (text[end] === '(') depth += 1
        else if (text[end] === ')' && --depth === 0) break
      }
      const line = text.slice(at, text.indexOf('\n', at)).trim()
      out.push({ key: `${relative(SERVER, path)}: ${line}`, body: text.slice(at, end + 1) })
    }
  }
  return out
}

describe('timers in the server', () => {
  test('finds them', () => {
    expect(timers().length).toBeGreaterThanOrEqual(3)
  })

  test('each one runs its work under a reason, or is named as calling nothing', () => {
    const without = timers().filter((one) => !/\bbecause\(/.test(one.body) && !(one.key in QUIET_TIMERS))
    expect(without.map((one) => one.key)).toEqual([])
  })

  test('a quiet timer named here still exists', () => {
    const keys = new Set(timers().map((one) => one.key))
    expect(Object.keys(QUIET_TIMERS).filter((key) => !keys.has(key))).toEqual([])
  })
})
