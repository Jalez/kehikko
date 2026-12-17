/**
 * What the host's busiest answers to modules cost, in process (no server): reading a project's messages
 * (`AgentMessages.read`, `unread`) with `MESSAGES` of them kept, and an answer asked again with the same content held to
 * the protocol's shape (`nothingToShow('steps.status', …)`, 50 steps).
 *
 *     bun dev/perf/door-answers-bench.ts                  # prints ms per call
 *     JSON=/some/file.json bun dev/perf/door-answers-bench.ts   # the numbers the scoreboard's budgets read
 *
 * Each number is put in the runner's speed: every round of a call is timed between two rounds of a fixed piece of work of
 * the same shape (a yardstick, below), and the number is the median of their ratios × what that work takes on the runner
 * the budgets were set on; then the median over `PROCESSES` fresh processes. Raw, one commit's unread read ranged 0.09–0.20 ms
 * over 40 runners. The raw numbers are kept beside (`…RawMs`, `rowsYardMs`, `textYardMs`).
 *
 * It lives in dev/perf so the gate measures the base with the same instrument (scoreboard-gate.yml copies dev/perf over
 * the base).
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'

import { nothingToShow } from '../../server/answers/answers.ts'
import { AgentMessages } from '../../server/messages/agentMessages.ts'
import { open } from '../../server/projects/canvases.ts'
import { addProject } from '../../server/projects/projects.ts'

/** Six from each of twenty senders, as many as a minute's send limit lets through: the host refuses the rest. */
const MESSAGES = 120
const PROCESSES = 5
const ROUNDS = 25
/** Rounds' worth of calls before the first round, so the compiler has settled. */
const WARM = 5
const now = Date.now()
const db = open(':memory:')
const folder = realpathSync(mkdtempSync(join(tmpdir(), 'door-answers-')))
const added = addProject(db, folder, 'bench')
if (!added.ok) throw new Error(added.why)
const project = added.project.id
const store = new AgentMessages(db, () => now)
const sender = (module: string, session: string) => ({ module, session, name: module, epic: 'methods', parts: [], kehikko: 'writing' })
for (let i = 0; i < MESSAGES; i++) store.send(project, sender('x.alpha', `s${i % 20}`), `message ${i} `.repeat(20), i % 3 ? { project: true } : { module: 'x.beta' }, null)
if (store.count(project) !== MESSAGES) throw new Error(`${store.count(project)} messages kept, not ${MESSAGES}: the reads would time something else`)
const reader = { module: 'x.beta', session: 'reader', epic: 'methods', parts: [], kehikko: 'writing' }
/* Worked out afresh on every ask, as the host does: a new object with the same content each time. */
const status = () => ({ steps: Array.from({ length: 50 }, (_, i) => ({ module: 'kehikot.journeys', id: `step-${i}`, turn: 'you', why: '', runs: [], refs: [{ ref: `gh#${i}`, state: 'open' }] })) })

/*
 * The yardsticks: fixed work that runs no host code, one of each call's own shape, because GitHub's runners differ in
 * kind and not only in speed. Held to one SQLite read for all, 15 of 120 measurements of one commit (40 runners, seven
 * kinds of CPU) were over a budget, and a change to one test file was red (#992). Held to its own shape each, none were,
 * and the worst was 3 % over the middle (4 % for `statusRepeat`, 6 % for `messageRead`).
 *
 * `REFERENCE_MS` is what each takes on the runner the budgets were set on: there the one yardstick before these took
 * 0.3 ms, and these are the medians of their ratio to it, × 0.3. Change it only with the budgets it scales
 * (dev/scoreboard/budgets.json), never to make a number fit.
 */
const REFERENCE_MS = { rows: 0.1145, text: 0.0099 }
/* A message read once its rows are parsed: a few rows looked up by key, then every kept row, all its
   columns, made into an object, held to the one kept from before column by column, and its date read. */
const yard = new Database(':memory:')
yard.run('create table kept (id integer primary key, project integer, at integer, a text, b text, c text, d text, e text, f text, g text, h text, i text, j integer, k integer, l integer, m integer, n text, o integer, p text, q text, r integer)')
yard.run('create index kept_project on kept (project, id)')
const insert = yard.prepare("insert into kept (project, at, a, b, c, d, e, g, h, i, k, l, o) values (1, ?, 'x.alpha', 'x.alpha', ?, ?, ?, ?, 'note', '[]', 0, 0, 0)")
for (let i = 0; i < MESSAGES; i++) insert.run(now, `s${i % 20}`, JSON.stringify({ epic: 'methods', parts: [], kehikko: 'writing', space: null }), JSON.stringify(i % 3 ? { project: true } : { module: 'x.beta' }), `message ${i} `.repeat(20))
type Kept = { id: number; at: number; a: string; g: string } & Record<string, string | number | null>
const pick = yard.prepare<Kept, [number, number, number]>('select * from kept where project = ? and id > ? and at >= ? order by id')
const byKey = yard.prepare<{ at: number }, [number]>('select at from kept where id = ?')
const before = new Map(pick.all(1, 0, 0).map((row) => [row.id, { row, day: new Date(row.at).toISOString() }]))
const same = (one: Kept, other: Kept) => {
  for (const key in one) if (one[key] !== other[key]) return false
  return true
}
const rows = () => {
  let found = 0
  for (let id = 1; id <= 5; id++) found += byKey.get(id)!.at > 0 ? 1 : 0
  return pick.all(1, 0, 0).filter((row) => {
    const had = before.get(row.id)!
    return same(had.row, row) && Date.parse(had.day) >= row.at && row.a === 'x.alpha' && row.g.length > 0
  }).length + found
}
/* An answer worked out again and found the same: made, written as text, and the text digested. */
const text = () => Bun.hash(JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ module: 'kehikot.journeys', id: `step-${i}`, turn: 'you', why: '', runs: [], refs: [{ ref: `gh#${i}`, state: 'open' }] }))))

const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!
const round4 = (ms: number) => Math.round(ms * 10_000) / 10_000
const timed = (run: () => unknown, calls: number) => {
  const start = performance.now()
  for (let i = 0; i < calls; i++) run()
  return (performance.now() - start) / calls
}
/** A call's time: raw (the median round) and in the runner's speed (the median of call ÷ yardstick, round by round). */
const warm = (run: () => unknown, yardstick: () => unknown, reference: number, calls: number) => {
  timed(run, WARM * calls)
  timed(yardstick, WARM * calls)
  const raw: number[] = []
  const yards: number[] = []
  const ratios: number[] = []
  for (let round = 0; round < ROUNDS; round++) {
    /* Each beside a yardstick before and after it, so a speed that drifts over the round is not read as the call's. */
    const before = timed(yardstick, calls)
    const took = timed(run, calls)
    const after = timed(yardstick, calls)
    raw.push(took)
    yards.push((before + after) / 2)
    ratios.push((2 * took) / (before + after))
  }
  return { ms: median(ratios) * reference, raw: median(raw), yardstick: median(yards) }
}

/** One process's numbers. */
function measured() {
  const read = warm(() => store.read(project, reader as never, { unread: false, limit: 20 }), rows, REFERENCE_MS.rows, 20)
  const unread = warm(() => store.unread(project, reader as never), rows, REFERENCE_MS.rows, 20)
  const repeat = warm(() => nothingToShow('steps.status', status()), text, REFERENCE_MS.text, 300)
  return {
    messageReadMs: read.ms,
    messageUnreadMs: unread.ms,
    statusRepeatMs: repeat.ms,
    messageReadRawMs: read.raw,
    messageUnreadRawMs: unread.raw,
    statusRepeatRawMs: repeat.raw,
    rowsYardMs: median([read.yardstick, unread.yardstick]),
    textYardMs: repeat.yardstick,
  }
}

/* How the code is compiled and where its memory lies is settled per process, and one process keeps its luck: the median of `PROCESSES` fresh ones. */
type Numbers = ReturnType<typeof measured>
const one = process.argv.includes('--one')
const each: Numbers[] = one
  ? [measured()]
  : Array.from({ length: PROCESSES }, () => JSON.parse(execFileSync(process.execPath, [import.meta.path, '--one'], { encoding: 'utf8', env: { ...process.env, JSON: '' }, stdio: ['ignore', 'pipe', 'inherit'] }).trim().split('\n').at(-1)!) as Numbers)
const numbers = Object.fromEntries(Object.keys(each[0]!).map((name) => [name, round4(median(each.map((had) => had[name as keyof Numbers])))]))
rmSync(folder, { recursive: true, force: true })
if (one) console.log(JSON.stringify(each[0]))
else for (const [name, ms] of Object.entries(numbers)) console.log(`${name}: ${ms} ms${name.includes('Yard') ? '' : ' per call'}`)
if (process.env.JSON) writeFileSync(process.env.JSON, JSON.stringify(numbers))
