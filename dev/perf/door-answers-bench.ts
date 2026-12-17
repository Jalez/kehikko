/**
 * What the host's busiest answers to modules cost, in process (no server): reading a project's messages
 * (`AgentMessages.read`, `unread`) with as many kept as the protocol allows (`LIMITS.MESSAGES_KEPT`), and an answer asked
 * again with the same content held to the protocol's shape (`nothingToShow('steps.status', …)`, 50 steps).
 *
 *     bun dev/perf/door-answers-bench.ts                  # prints ms per call
 *     JSON=/some/file.json bun dev/perf/door-answers-bench.ts   # the numbers the scoreboard's budgets read
 *
 * Each number is the median of `ROUNDS` rounds of `CALLS` warm calls, put in this runner's speed: every round of a call
 * is timed beside a round of a fixed piece of work that runs no host code (`calibrate`: rows of a SQLite table read and
 * parsed, the shape of a message read), and the number is the median of their ratios × `REFERENCE_MS`, what that work
 * takes on the runner the budgets were set on. A slow GitHub runner slows both alike: one commit's raw read ranged
 * 0.16–0.39 ms over a day of gate runs (base and head of one run within 10 % of each other), which no budget can hold.
 * The raw numbers are kept beside (`…RawMs`, `calibrationMs`).
 *
 * It lives in dev/perf so the gate measures the base with the same instrument (scoreboard-gate.yml copies dev/perf over
 * the base).
 */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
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

/*
 * The yardstick: what `calibrate` takes on a typical CI ubuntu-24.04 runner. Measured 0.26–0.38 ms over three gate runs
 * of main's code on 2026-12-17 (#981); 0.3 is their middle. Change it only with the budgets it scales
 * (dev/scoreboard/budgets.json), never to make a number fit.
 */
const REFERENCE_MS = 0.3
const yard = new Database(':memory:')
yard.run('create table rows (id integer primary key, project integer, body text, to_json text)')
const insert = yard.prepare('insert into rows (project, body, to_json) values (?, ?, ?)')
for (let i = 0; i < LIMITS.MESSAGES_KEPT; i++) insert.run(1, `message ${i} `.repeat(20), JSON.stringify(i % 3 ? { project: true } : { module: 'x.beta' }))
const pick = yard.prepare<{ id: number; body: string; to_json: string }, [number]>('select * from rows where project = ? order by id')
/* Host-free work of a message read's shape: every kept row read, its JSON parsed, filtered. */
const calibrate = () => pick.all(1).filter((row) => (JSON.parse(row.to_json) as { project?: boolean }).project && row.body.length > 0).length

const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!
const round3 = (ms: number) => Math.round(ms * 1000) / 1000
const timed = (run: () => unknown) => {
  const start = performance.now()
  for (let i = 0; i < CALLS; i++) run()
  return (performance.now() - start) / CALLS
}
/** A call's time per call: raw (the median round) and in the runner's speed (the median of call ÷ yardstick, round by round). */
const warm = (run: () => unknown) => {
  run()
  calibrate()
  const raw: number[] = []
  const yardstick: number[] = []
  const ratios: number[] = []
  for (let round = 0; round < ROUNDS; round++) {
    const was = timed(calibrate)
    const took = timed(run)
    raw.push(took)
    yardstick.push(was)
    ratios.push(took / was)
  }
  return { ms: round3(median(ratios) * REFERENCE_MS), raw: round3(median(raw)), yardstick: median(yardstick) }
}

const read = warm(() => store.read(project, reader as never, { unread: false, limit: 20 }))
const unread = warm(() => store.unread(project, reader as never))
const repeat = warm(() => nothingToShow('steps.status', status()))
const numbers = {
  messageReadMs: read.ms,
  messageUnreadMs: unread.ms,
  statusRepeatMs: repeat.ms,
  messageReadRawMs: read.raw,
  messageUnreadRawMs: unread.raw,
  statusRepeatRawMs: repeat.raw,
  calibrationMs: round3(median([read.yardstick, unread.yardstick, repeat.yardstick])),
}
rmSync(folder, { recursive: true, force: true })
for (const [name, ms] of Object.entries(numbers)) console.log(`${name}: ${ms} ms${name.startsWith('calibration') ? '' : ' per call'}`)
if (process.env.JSON) writeFileSync(process.env.JSON, JSON.stringify(numbers))
