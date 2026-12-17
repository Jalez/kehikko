import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SpaceNode } from 'kehikot-module-protocol'

import { AgentStarts } from '../../server/agents/agentStarts.ts'
import { parentConversationOf } from '../../server/agents/orchestrator/orchestration.ts'
import { blockedOf, withBlocked } from '../../server/agents/orchestrator/runBlocked.ts'
import { toldParent } from '../../server/agents/orchestrator/silentRuns.ts'
import { ParentStore } from '../../server/agents/orchestrator/store.ts'
import { parentReader, reportedTo } from '../../server/agents/orchestrator/subSpaceReports.ts'
import { OrchestratorWatcher, type RunLook } from '../../server/agents/orchestrator/watch.ts'
import { AgentMessages } from '../../server/messages/agentMessages.ts'
import { ensureDoorPlaces } from '../../server/messages/doorPlaces.ts'
import { open } from '../../server/projects/canvases.ts'
import { addProject, type Project } from '../../server/projects/projects.ts'
import { ensureSettings } from '../../server/settings/agentSettings.ts'
import type { Entry } from '../../src/shared/inbox.ts'

/**
 * A parent's reference hour: what the host's wakes put into its conversation while its sub-spaces work, measured on
 * the watcher itself (`OrchestratorWatcher`) over the real message store, on a clock of its own. The scoreboard's
 * `wakeLoadTokensPerHour` (`static.ts`), with a budget that only goes down.
 *
 * The hour is the shape of Root's on 2026-12-17, when it was woken about 30 times an hour:
 * - ten runs it started, one a sub-space, each ending a turn every 20 minutes, a report to it seconds before — but
 *   the last, which ends its turns with no word at all, and the third turn of the ninth, which forgets to report;
 * - three questions to it, in the middle of a turn;
 * - one run blocked on a permission prompt for eight minutes, one whose prompt is answered in half a minute;
 * - one conversation the person started, ending a turn every six minutes.
 * Of these 47 happenings three are news no message tells it: the blocked prompt, the run that never said anything, and,
 * riding along if a wake comes by, the turn that forgot to report.
 */

const AGENT = 'stand.one'
const ROOT = { module: AGENT, session: 'c-root' }
const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const RUNS = 10
const START = Date.parse('2026-12-17T10:00:00Z')

const spaceId = (n: number): string => `part-${n}`
const TREE: SpaceNode[] = Array.from({ length: RUNS + 1 }, (_, n) => ({ id: spaceId(n), name: `Part ${n}`, children: [] }))

export interface WakeLoad {
  /** Each wake the parent was sent: how far into the hour, and its whole text. */
  wakes: { at: number; body: string }[]
  /** Those texts at four bytes a token. */
  tokens: number
}

/** What can happen in the hour: a run's turn changes, a run writes to the parent, the person's conversation changes. */
interface Acts {
  turn(n: number, state: 'working' | 'finished' | 'waits'): void
  send(n: number, kind: 'report' | 'question'): void
  person(state: 'working' | 'done', label: string): void
}

/** The hour, as it happens: each act at its time, in order. */
function happenings({ turn, send, person }: Acts): { at: number; act: () => void }[] {
  const events: { at: number; act: () => void }[] = []
  const then = (ms: number, act: () => void) => void events.push({ at: START + ms, act })
  for (let n = 0; n < RUNS; n += 1) {
    then(0, () => turn(n, 'working'))
    for (let k = 0; k < 3; k += 1) {
      const end = k * 20 * MINUTE + (n + 1) * 100 * SECOND
      const silent = n === RUNS - 1 || (n === RUNS - 2 && k === 2)
      if (!silent) then(end - 5 * SECOND, () => send(n, 'report'))
      then(end, () => turn(n, 'finished'))
      /* The parent answers, and it goes on; one that said nothing goes on later, when somebody looks at it. */
      then(end + (silent ? 8 : 3) * MINUTE, () => turn(n, 'working'))
    }
  }
  for (const [n, minute] of [[0, 12], [3, 33], [6, 52]] as const) then(minute * MINUTE, () => send(n, 'question'))
  then(10 * MINUTE, () => turn(1, 'waits'))
  then(18 * MINUTE, () => turn(1, 'working'))
  then(30 * MINUTE, () => turn(2, 'waits'))
  then(30 * MINUTE + 30 * SECOND, () => turn(2, 'working'))
  for (let k = 0; k < 10; k += 1) {
    then(k * 6 * MINUTE, () => person('working', 'With the person'))
    then(k * 6 * MINUTE + 4 * MINUTE, () => person('done', `Turn ${k}`))
  }
  return events.sort((a, b) => a.at - b.at)
}

/** A clock of the hour's own, and the watcher's timers on it. */
class HourClock {
  now = START
  #timers: { at: number; run: () => void }[] = []
  readonly timers = {
    set: (run: () => void, ms: number) => {
      const one = { at: this.now + ms, run }
      this.#timers.push(one)
      return one
    },
    clear: (handle: unknown) => void (this.#timers = this.#timers.filter((one) => one !== handle)),
  }

  /** Every event and every timer due within the hour, in order, with `after` run after each. */
  async run(events: { at: number; act: () => void }[], after: () => Promise<unknown>): Promise<void> {
    for (;;) {
      const timer = this.#timers.reduce<{ at: number; run: () => void } | null>((first, one) => (first === null || one.at < first.at ? one : first), null)
      const event = events[0]
      const next = Math.min(timer?.at ?? Infinity, event?.at ?? Infinity)
      if (next > START + HOUR) return
      this.now = next
      if (event && event.at === next) events.shift()!.act()
      else {
        this.timers.clear(timer)
        timer!.run()
      }
      await after()
    }
  }
}

/** The parent starts a run in sub-space `n`: its start's id. */
function started(starts: AgentStarts, project: Project, parent: number, n: number): number {
  const got = starts.byConversation(
    { project: project.id, module: AGENT, asker: ROOT, agent: { module: AGENT, name: 'Agent' }, title: `Run ${n}`, brief: `Brief ${n}`, place: { epic: spaceId(n), parts: [], kehikko: null, space: [spaceId(n)] }, folder: project.path, step: null, parent: { id: parent, depth: 1 } },
    new Map(),
    { running: 100, hour: 100, top: [] },
  )
  if (!got.ok) throw new Error(got.why)
  starts.answered(got.row.id, `c-run-${n}`, false)
  return got.row.id
}

export async function wakeLoad(): Promise<WakeLoad> {
  const folder = mkdtempSync(join(tmpdir(), 'wake-load-'))
  const db = open(join(folder, 'frame.sqlite'))
  let watcher: OrchestratorWatcher | null = null
  try {
    ensureDoorPlaces(db)
    ensureSettings(db)
    const at = join(folder, 'project')
    mkdirSync(at)
    const added = addProject(db, at, 'project')
    if (!added.ok) throw new Error(added.why)
    const project = added.project

    const hour = new HourClock()
    const clock = () => hour.now
    const starts = new AgentStarts(db, clock)
    const store = new ParentStore(db, clock)
    const messages = new AgentMessages(db, clock)
    const looks = new Map<number, RunLook>()
    const entries = new Map<string, Entry>()
    const wakes: WakeLoad['wakes'] = []

    const parent = store.of(project.id, [])
    store.seen(parent.id, ROOT.module, ROOT.session, 'tok')
    const liveIn = (_p: number, space: readonly string[]) => (space.length ? [] : [ROOT])
    const openNow = () => [...entries.values()]
    const reader = (to: { self: typeof ROOT; space: readonly string[] }) => parentReader(to.self, to.space, openNow())
    watcher = new OrchestratorWatcher({
      store,
      starts,
      orchestration: { drain: async () => 0, liveIn, conversationOf: (row) => parentConversationOf(row, liveIn(row.project, row.space)), of: () => null },
      projectById: (id) => (id === project.id ? project : null),
      tree: () => TREE,
      entries: openNow,
      nameOf: () => 'Agent',
      runs: async () => new Map(looks),
      spaces: async () => ({ state: new Map(), blockers: new Map() }),
      step: async () => null,
      links: () => [],
      reported: (id, space, since, to) => reportedTo(messages.all(id), space, since, to && reader(to)),
      toldParent: (id, who, since, to) => toldParent(messages.all(id), who, since, reader(to)),
      say: (_p, _to, body) => {
        wakes.push({ at: hour.now - START, body: withBlocked(body, (start) => blockedOf(openNow(), starts.get(Number(start))!)) })
        return { ok: true, id: wakes.length }
      },
      moduleUp: () => true,
      wakeModule: async () => true,
      inbox: () => {},
      rule: () => 'limits',
      changed: () => {},
      now: clock,
      timers: hour.timers,
    })

    const entry = (session: string, space: number, state: Entry['state'], label: string) =>
      void entries.set(session, { module: AGENT, name: 'Agent', id: session, label, state, priority: 'normal', refs: [], place: { epic: spaceId(space), parts: [], space: [spaceId(space)] }, session, entered: hour.now, opened: hour.now, closed: null, how: null, seen: null, dismissed: null, origin: 'module' } as unknown as Entry)
    const send = (n: number, kind: 'report' | 'question') => {
      const sent = messages.send(project.id, { module: AGENT, session: `c-run-${n}`, name: 'Agent', epic: spaceId(n), parts: [], space: [spaceId(n)], kehikko: null }, 'What was done, what is left and what is needed.', { session: ROOT }, null, { kind })
      if (!sent.ok) throw new Error(sent.why)
    }
    const runs = Array.from({ length: RUNS }, (_, n) => started(starts, project, parent.id, n))
    const turn = (n: number, state: 'working' | 'finished' | 'waits') => {
      looks.set(runs[n]!, state === 'waits' ? { state, waits: 'permission' } : { state })
      entry(`c-run-${n}`, n, state === 'working' ? 'working' : state === 'finished' ? 'done' : 'attention', state === 'waits' ? 'waiting for your permission to use Bash: git push origin HEAD' : `Run ${n}`)
    }

    await hour.run(happenings({ turn, send, person: (state, label) => entry('c-person', RUNS, state, label) }), () => watcher!.look(project.id))
    return { wakes, tokens: wakes.reduce((sum, one) => sum + Math.ceil(Buffer.byteLength(one.body) / 4), 0) }
  } finally {
    watcher?.close()
    db.close()
    rmSync(folder, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const { wakes, tokens } = await wakeLoad()
  for (const one of wakes) console.log(`${(one.at / MINUTE).toFixed(1)} min  ${one.body}\n`)
  console.log(`${wakes.length} wakes, ${tokens} tokens in the hour`)
}
