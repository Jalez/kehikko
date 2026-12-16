/**
 * What the host's busiest answers to modules cost, in process (no server): reading a project's messages
 * (`AgentMessages.read`, `unread`) with as many kept as the protocol allows (`LIMITS.MESSAGES_KEPT`), and an answer asked
 * again with the same content held to the protocol's shape (`nothingToShow('steps.status', …)`, 50 steps).
 *
 *     bun dev/perf/door-answers-bench.ts                  # prints ms per call
 *     JSON=/some/file.json bun dev/perf/door-answers-bench.ts   # the numbers the scoreboard's budgets read
 *
 * Each number is the median of `ROUNDS` rounds of `CALLS` warm calls. It lives in dev/perf so the gate measures the base
 * with the same instrument (scoreboard-gate.yml copies dev/perf over the base).
 */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LIMITS } from 'kehikot-module-protocol'

import { nothingToShow } from '../../server/answers/answers.ts'
import { AgentMessages } from '../../server/messages/agentMessages.ts'
import { open } from '../../server/projects/canvases.ts'
import { addProject } from '../../server/projects/projects.ts'

const ROUNDS = 7
const CALLS = 50
const now = Date.now()
const db = open(':memory:')
const folder = realpathSync(mkdtempSync(join(tmpdir(), 'door-answers-')))
const added = addProject(db, folder, 'bench')
if (!added.ok) throw new Error(added.why)
const project = added.project.id
const store = new AgentMessages(db, () => now)
const sender = (module: string, session: string) => ({ module, session, name: module, epic: 'methods', parts: [], kehikko: 'writing' })
for (let i = 0; i < LIMITS.MESSAGES_KEPT; i++) store.send(project, sender('x.alpha', `s${i % 20}`), `message ${i} `.repeat(20), i % 3 ? { project: true } : { module: 'x.beta' }, null)
const reader = { module: 'x.beta', session: 'reader', epic: 'methods', parts: [], kehikko: 'writing' }
/* Worked out afresh on every ask, as the host does: a new object with the same content each time. */
const status = () => ({ steps: Array.from({ length: 50 }, (_, i) => ({ module: 'kehikot.journeys', id: `step-${i}`, turn: 'you', why: '', runs: [], refs: [{ ref: `gh#${i}`, state: 'open' }] })) })

const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!
const warm = (run: () => unknown): number => {
  run()
  const rounds: number[] = []
  for (let round = 0; round < ROUNDS; round++) {
    const start = performance.now()
    for (let i = 0; i < CALLS; i++) run()
    rounds.push((performance.now() - start) / CALLS)
  }
  return Math.round(median(rounds) * 1000) / 1000
}

const numbers = {
  messageReadMs: warm(() => store.read(project, reader as never, { unread: false, limit: 20 })),
  messageUnreadMs: warm(() => store.unread(project, reader as never)),
  statusRepeatMs: warm(() => nothingToShow('steps.status', status())),
}
rmSync(folder, { recursive: true, force: true })
for (const [name, ms] of Object.entries(numbers)) console.log(`${name}: ${ms} ms per call`)
if (process.env.JSON) writeFileSync(process.env.JSON, JSON.stringify(numbers))
