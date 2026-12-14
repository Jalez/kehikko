/*
 * The facts asks of one Claude module, replayed: what monitor's traffic showed on 2026-12-14 (bursts of 18 asks, two
 * a burst, every few seconds while agents worked) made by the readers as they were and through `FactsCache`.
 *
 * A burst is a reread on news (an Inbox report, a tracker read, a module's server asking): `steps.status` asks each
 * conversation's facts through its own 5 s keep (`StepStatus`), and the parents' watcher asks each run's facts again
 * with no keep (`orchestrator/wiring.ts`, `looksOf`). In the replay, 18 conversations, a burst every 2.5 s for ten
 * minutes, and one conversation's turn moving (its items' state) every 20 s, as reports said.
 *
 *     bun dev/perf/facts-replay.ts
 */
import { FactsCache, type FactsAsk } from '../../server/agents/factsCache.ts'

const CONVERSATIONS = 18
const BURST_EVERY_MS = Number(process.env.BURST_EVERY_MS ?? 40_000)
const TURN_EVERY_MS = 20_000
const MINUTES = 10
const OLD_KEEP_MS = 5_000

const tokens = Array.from({ length: CONVERSATIONS }, (_, at) => `t${at}`)
const one = (token: string) => ({ module: 'kehikot.claude', token, project: '/p' })
const items = (turned: number) => tokens.map((token, at) => ({ id: `c-${token}`, state: at === turned % CONVERSATIONS && turned % 2 ? 'done' : 'working', label: 'L', session: `s-${token}` }))

/* As it was: a 5 s keep for steps.status, none for the watcher. */
let old = 0
const kept = new Map<string, number>()
for (let at = 0; at < MINUTES * 60_000; at += BURST_EVERY_MS) {
  for (const token of tokens) {
    const last = kept.get(token)
    if (last === undefined || at - last >= OLD_KEEP_MS) {
      old += 1
      kept.set(token, at)
    }
    old += 1
  }
}

/* Through the cache: both readers, the module's report before each burst. */
let now = 0
let asked = 0
const ask: FactsAsk = async ({ token }) => {
  asked += 1
  return { said: { running: true, working: true }, session: `s-${token}` }
}
const cache = new FactsCache(ask, () => now)
for (now = 0; now < MINUTES * 60_000; now += BURST_EVERY_MS) {
  cache.reported('kehikot.claude', items(Math.floor(now / TURN_EVERY_MS)))
  for (const token of tokens) await cache.facts(one(token), 1500)
  for (const token of tokens) await cache.facts(one(token), 1500)
}

console.log(`${CONVERSATIONS} conversations, a reread every ${BURST_EVERY_MS / 1000} s for ${MINUTES} min, one turn every ${TURN_EVERY_MS / 1000} s`)
console.log(`  before: ${old} asks of the module (${(old / MINUTES).toFixed(0)} a minute)`)
console.log(`  after:  ${asked} asks of the module (${(asked / MINUTES).toFixed(1)} a minute)`)
