import { attention } from '../../src/host/moduleMenu.ts'
import { restartable } from '../../src/host/restartModule.ts'
import { runControl } from '../../src/host/runState.ts'
import { noticeOf } from '../../src/host/standing.ts'
import { moduleRow, rowPresses, rowShows, type Told, type UpdateRow } from '../../src/host/updateModel.ts'
import { outcomeOf, restartOutcome, toldOf } from '../../src/host/updatesEngine.ts'
import type { Checkout, Outcome } from '../../src/host/updates.ts'
import { anywayDesk, Arms, keptSentence, stopAnyway, type AnywayWorld } from '../../server/modules/anyway.ts'
import { planHalt } from '../../server/modules/haltPlan.ts'
import type { Runnable } from '../../server/modules/launch.ts'
import { judge } from '../../server/modules/portTaken.ts'
import type { Registration } from '../../server/modules/registrations.ts'
import { restartModuleDesk, STARTED_OUTSIDE } from '../../server/modules/restartModule.ts'
import { stopModuleDesk } from '../../server/modules/stopModule.ts'
import { proveListener, takeOver, type Processes } from '../../server/modules/takeover.ts'
import { REFUSALS, refusalKey } from './refusals.ts'

/**
 * A module's life, as a state machine a test can walk to the end of — and every press in it is the
 * real code's.
 *
 * ## Why
 *
 * A Terminal set to stay running lived through an update. The update swapped its install
 * (`installed/<id>` → `installed/.previous/<id>`), the process's working directory followed the
 * rename, and after the host restarted the identity check (`proveListener`) found it running from
 * somewhere other than its registered directory. Its row in Updates went red with two buttons, and
 * both were refused. Nothing the person could press got them out.
 *
 * That is a CLASS of bug — a state where the person is shown a problem and no offered action
 * resolves it — and this file is how it is kept out: `explore` walks every state reachable from a
 * few starting points by the events that happen to a module, and `check` holds each one to three
 * rules (see `Finding`).
 *
 * ## What is the code's and what is the model's
 *
 * The model owns only the WORLD: whether a process is on the port, where it runs from, whether this
 * host holds it, what the person set. Everything that decides is imported:
 *
 *  - what the page shows and offers: `moduleRow` + `rowShows`/`rowPresses` (the Updates row),
 *    `noticeOf` (the container), `runControl` (Start/Stop in the modules list), `restartable`
 *    (Restart module in the Container menu), `attention` (the "needs you" sentence);
 *  - what a press comes to: `planHalt` (the order of the restart guard), `proveListener`, `judge`,
 *    `takeOver`, `stopAnyway`, and the route desks themselves — `anywayDesk`, `restartModuleDesk`,
 *    `stopModuleDesk` — fed a fake operating system (`fakeOs`) that answers from the world.
 *
 * So a change to any of those is a change to what this walks.
 *
 * ## What is not modelled
 *
 * Transient covers (starting, updating, restarting) are not states here: each event runs to its
 * end, as `moduleUpdate.ts` does, and a cover ends by itself. A start that never answers, GitHub
 * being unreachable, and an unreadable checkout are out of scope: they are not about the process.
 */

export const MODEL_ID = 'kehikot.terminal'
const NAME = 'Terminal'
/** Paths that exist nowhere, so `within` compares them as written. */
const ROOT = '/nonexistent-kehikot-model'
export const INSTALLED = `${ROOT}/installed/${MODEL_ID}`
export const PREVIOUS = `${ROOT}/installed/.previous/${MODEL_ID}`
const ELSEWHERE = `${ROOT}/home/someone/terminal`
const STRANGER_DIR = `${ROOT}/Applications/Other.app`
const URL_ = 'http://127.0.0.1:7920'
const PORT = 7920
const PID = 4100
const STRANGER_PID = 4200

/**
 * Where the module's process runs from:
 *  - `installed`: its registered directory;
 *  - `previous`: the generation an update moved aside (`installed/.previous/<id>`), which a running
 *    process's working directory follows;
 *  - `gone`: a generation a second update removed — the process holds a directory that no longer
 *    exists, and its working directory cannot be read;
 *  - `elsewhere`: a copy somebody started from their own folder.
 */
export type Where = 'installed' | 'previous' | 'gone' | 'elsewhere'

export interface Proc {
  where: Where
  /** This host holds its child (`Nursery.holds`): started by this host process. */
  ours: boolean
  /** It runs the code the install holds now. */
  current: boolean
}

export interface Settings {
  /** The registration says `keep`: the host never stops it by itself. */
  keep: boolean
  /** "Keep modules up to date automatically". */
  autoUpdate: boolean
  /** The person's rule for an agent's `restart_module`. */
  agentRestart: 'never' | 'ask' | 'always'
  /** The module states its build commit, so staleness is judged from it and outlives a host restart. */
  statesBuild: boolean
  /** Containers pin it to a tagged version. */
  pinned: boolean
}

export interface World {
  settings: Settings
  /** The module's own process on its port, or null. */
  proc: Proc | null
  /** Another program (not the module) holds the port. Only while `proc` is null. */
  stranger: boolean
  /** The host put it down because nothing needed it; started when a kehikko with it opens. */
  asleep: boolean
  /** A person pressed Stop (`StoppedByPerson`, in memory). */
  stoppedByPerson: boolean
  /** It exited without being asked. */
  crashed: boolean
  /** A newer release is waiting. */
  updateWaiting: boolean
  /** An update a person pressed could not stop it, so its release waits for the next restart (`ReleaseWaits.hold`). In host memory. */
  releaseHeld: boolean
  /** The Updates row's outcome, as the page holds it. Lost when the page reloads. */
  outcome: Outcome | null
  /** `Staleness.leftBehind`: an update could not restart it. In host memory only. */
  leftBehind: string | null
  /** The last refusal the person was shown, by `REFUSALS` key: what tells them which act is theirs. */
  said: string | null
}

/* ---------------- the fake operating system the real guards are asked through ---------------- */

interface Live {
  world: World
  /** The module's process was signalled and has gone. */
  killed: boolean
}

function cwdOfWhere(where: Where): string | null {
  switch (where) {
    case 'installed':
      return INSTALLED
    case 'previous':
      return PREVIOUS
    case 'elsewhere':
      return ELSEWHERE
    case 'gone':
      return null
  }
}

function fakeOs(live: Live): Processes {
  const listener = (): number | null => {
    if (live.world.proc && !live.killed) return PID
    if (live.world.stranger) return STRANGER_PID
    return null
  }
  return {
    listenerOf: async () => listener(),
    cwdOf: async (pid) => (pid === PID && live.world.proc ? cwdOfWhere(live.world.proc.where) : pid === STRANGER_PID ? STRANGER_DIR : null),
    groupOf: async (pid) => (pid === PID || pid === STRANGER_PID ? pid : null),
    commandOf: async (pid) => (pid === PID ? './run.sh' : pid === STRANGER_PID ? 'other-app' : null),
    signalGroup: (pgid) => {
      if (pgid === PID) live.killed = true
      if (pgid === STRANGER_PID) throw new Error('the model never lets a stranger be signalled')
    },
    signal: (pid) => {
      if (pid === PID) live.killed = true
    },
    portFree: async () => listener() === null,
    ownGroup: async () => 77,
    sleep: async () => {},
  }
}

const answersAsOf = (live: Live) => async (): Promise<string | null> => (live.world.proc && !live.killed ? MODEL_ID : null)

function registrationOf(world: World): Registration {
  return { id: MODEL_ID, url: URL_, dir: INSTALLED, file: `${ROOT}/modules/${MODEL_ID}.json`, ...(world.settings.keep ? { keep: true } : {}) } as Registration
}

const RUN: Runnable = { id: MODEL_ID, dir: INSTALLED, script: `${INSTALLED}/run.sh`, command: `${INSTALLED}/run.sh`, url: URL_, port: PORT } as Runnable

function reached(world: World): boolean {
  return world.proc !== null || world.stranger
}

/* ---------------- what a restart comes to: `Restarts.restart`, through `planHalt` ---------------- */

type Came = { ok: true; world: World } | { ok: false; why: string; kept?: boolean; external?: true }

/**
 * Started by this host, from the install as it is now. A start through `Restarts.restart` puts a held
 * release in first (`releases.apply`, while it is down); the lifecycle's own start does not.
 */
function broughtUp(world: World, how: { applies?: boolean } = { applies: true }): World {
  const applied = how.applies !== false && world.releaseHeld
  return {
    ...world,
    proc: { where: 'installed', ours: true, current: true },
    stranger: false,
    asleep: false,
    stoppedByPerson: false,
    crashed: false,
    leftBehind: null,
    ...(applied ? { updateWaiting: false, releaseHeld: false } : {}),
  }
}

/**
 * `Restarts.restart` (and `haltForRestart`) on the world: the plan is `planHalt`'s, and each way of
 * stopping is the real function on the fake OS. A start that is let through always answers.
 */
async function restartIn(world: World, how: { heldOnly?: boolean; anyway?: number } = {}): Promise<Came> {
  const live: Live = { world, killed: false }
  const os = fakeOs(live)
  if (!reached(world)) return { ok: true, world: broughtUp({ ...world, proc: null }) }
  const plan = await planHalt({
    reached: true,
    registered: true,
    heldOnly: how.heldOnly === true,
    holds: world.proc?.ours === true,
    keep: world.settings.keep,
    plain: false,
    anyway: how.anyway !== undefined,
    occupied: async () => judge(MODEL_ID, await proveListener(RUN, os), await answersAsOf(live)()),
  })
  switch (plan.do) {
    case 'not-running':
      return { ok: true, world: broughtUp(world) }
    case 'refuse':
      if (plan.refusal === 'kept') return { ok: false, kept: true, why: keptSentence(MODEL_ID, URL_) }
      if (plan.refusal === 'started-outside') return { ok: false, why: STARTED_OUTSIDE, external: true }
      return { ok: false, why: `Another program answers at ${URL_}, so ${NAME} was left as it is.` }
    case 'move':
      /* The stranger keeps the old port; the module runs on another one. */
      return { ok: true, world: broughtUp({ ...world, stranger: false }) }
    case 'stop-anyway': {
      const stopped = await stopAnyway(MODEL_ID, RUN, how.anyway as number, anywayWorld(live))
      if (!stopped.ok) return { ok: false, kept: true, why: stopped.why }
      return { ok: true, world: broughtUp(world) }
    }
    case 'halt': {
      if (world.proc?.ours) return { ok: true, world: broughtUp(world) }
      if (how.heldOnly) return { ok: false, why: STARTED_OUTSIDE }
      const taken = await takeOver(MODEL_ID, RUN, os)
      if (taken.kind === 'refused') return { ok: false, why: taken.why, external: true }
      return { ok: true, world: broughtUp(world) }
    }
  }
}

function anywayWorld(live: Live): AnywayWorld {
  return {
    ours: () => (live.world.proc?.ours && !live.killed ? PID : null),
    stopOurs: () => {
      live.killed = true
      return 'stopped' as never
    },
    os: fakeOs(live),
    answersAs: answersAsOf(live),
  }
}

/* ---------------- the events: what happens to a module without a press ---------------- */

export type EventName =
  | 'publish'
  | 'auto-update'
  | 'host-restart'
  | 'app-relaunch'
  | 'crash'
  | 'stranger-takes-port'
  | 'stranger-leaves'
  | 'own-copy-started'
  | 'sleep'
  | 'kehikko-opened'
  | 'agent-restart'

/** The person's own acts outside Kehikot, possible only when a sentence they were shown names them. */
export type PersonAct = 'stop-own-copy' | 'stop-stranger'

/**
 * An update, as `updateModuleNow` in `server/supervisor/moduleUpdate.ts` runs a release swap
 * (`updateBySwap` in `updates.ts`): the module is stopped in `merged`, before the folders are swapped.
 * When that stop is refused the swap is not made: the release waits (`ReleaseWaits.hold`) for the
 * next restart, and the process runs on from its own folder.
 */
async function updateIn(world: World): Promise<World> {
  const checkout = readingOf({ ...world, updateWaiting: false }) as Checkout
  const outcome = (module: unknown) => outcomeOf(MODEL_ID, { checkout, changed: ['run.sh', 'serve.ts', 'bundle.json'], module } as never)
  if (!reached(world)) return { ...world, updateWaiting: false, releaseHeld: false, said: null, outcome: outcome({ ran: 'idle' }) }
  const came = await restartIn(world)
  if (came.ok) return { ...came.world, updateWaiting: false, releaseHeld: false, said: null, outcome: outcome({ ran: 'restarted' }) }
  return { ...world, releaseHeld: true, said: refusalKey(came.why), outcome: outcome({ ran: 'stale', why: came.why, ...(came.kept ? { kept: true } : {}), ...(came.external ? { external: true } : {}) }) }
}

async function eventIn(world: World, event: EventName): Promise<World | null> {
  const s = world.settings
  switch (event) {
    case 'publish':
      return world.updateWaiting ? null : { ...world, updateWaiting: true }
    case 'auto-update':
      /* The switch takes it once it is off screen or stops; a kept module that runs waits for its sessions. */
      if (!s.autoUpdate || !world.updateWaiting || (s.keep && world.proc)) return null
      return updateIn(world)
    case 'host-restart':
      /* Modules are detached and outlive the host; the new host holds none, and forgot what it knew.
         The page outlives it too, and keeps the outcome of the last press on the row. */
      return { ...world, proc: world.proc ? { ...world.proc, ours: false } : null, leftBehind: null, releaseHeld: false, stoppedByPerson: false, said: null }
    case 'app-relaunch':
      /* Quitting stops what is not kept; a kept one runs on, nobody's child. */
      if (world.proc && !s.keep && world.proc.where !== 'elsewhere') {
        return { ...world, proc: null, asleep: true, leftBehind: null, releaseHeld: false, outcome: null, stoppedByPerson: false, said: null }
      }
      return { ...world, proc: world.proc ? { ...world.proc, ours: false } : null, leftBehind: null, releaseHeld: false, outcome: null, stoppedByPerson: false, said: null }
    case 'crash':
      return world.proc && world.proc.where !== 'elsewhere' ? { ...world, proc: null, crashed: true, said: null } : null
    case 'stranger-takes-port':
      return world.proc || world.stranger ? null : { ...world, stranger: true }
    case 'stranger-leaves':
      return world.stranger ? { ...world, stranger: false } : null
    case 'own-copy-started':
      return world.proc || world.stranger ? null : { ...world, proc: { where: 'elsewhere', ours: false, current: true }, asleep: false, crashed: false }
    case 'sleep':
      return world.proc?.ours && !s.keep ? { ...world, proc: null, asleep: true } : null
    case 'kehikko-opened':
      /* The lifecycle starts what a kehikko needs; one stopped by a person stays stopped. */
      if (!world.asleep || world.stoppedByPerson || reached(world)) return null
      return broughtUp(world, { applies: false })
    case 'agent-restart': {
      if (s.agentRestart !== 'always' || !reached(world)) return null
      const out = await restartModulePress(world)
      return out.refused ? null : out.world
    }
  }
}

function personActIn(world: World, act: PersonAct): World | null {
  if (act === 'stop-own-copy') return world.proc?.where === 'elsewhere' ? { ...world, proc: null, said: null } : null
  return world.stranger ? { ...world, stranger: false, said: null } : null
}

/* ---------------- what the page shows, from the code that draws it ---------------- */

function readingOf(world: World): Checkout {
  return {
    id: MODEL_ID,
    name: NAME,
    dir: INSTALLED,
    branch: null,
    commit: 'abc1234',
    dirty: false,
    upstream: null,
    behind: world.updateWaiting ? 1 : 0,
    ahead: 0,
    incoming: [],
    fetchFailed: null,
    blocked: null,
  }
}

/**
 * What the server tells the Updates panel beyond the checkout (`/host/updates`, read through `toldOf`
 * in `updatesEngine.ts`): `kept` is `keptAndRunning` in `server.ts` — kept, answering, and held or
 * proven by the real `proveListener` — which also records one proven to run from the generation an
 * update moved aside as stale.
 */
async function toldOfWorld(world: World): Promise<Told> {
  const told: Record<string, unknown> = {}
  const proc = world.proc
  let kept = false
  let previous = false
  let outside = false
  if (world.settings.keep && reached(world)) {
    if (proc?.ours) kept = true
    else {
      const live: Live = { world, killed: false }
      const proof = await proveListener(RUN, fakeOs(live))
      kept = proof.kind === 'proven'
      previous = kept && proc?.where === 'previous'
      /* Answering as the module (a manifest was read), and unproven. */
      outside = !kept && proc !== null && proof.kind === 'unproven'
    }
  }
  const stale = world.leftBehind ?? (previous ? `${NAME} still runs the version from before its last update, from ${PREVIOUS}.` : null)
  if (world.settings.statesBuild && proc && !proc.current && proc.where !== 'elsewhere') {
    told.older = `${NAME} is running older code than its checkout: Restart it to run them.`
  } else if (stale) told.stale = stale
  const check = { checkouts: [], stale: told.stale ? { [MODEL_ID]: told.stale } : {}, older: told.older ? { [MODEL_ID]: told.older } : {}, kept: kept ? [MODEL_ID] : [], outside: outside ? [MODEL_ID] : [], holds: [] }
  return toldOf(check as never, world.outcome ? { [MODEL_ID]: world.outcome } : {}, () => false)[MODEL_ID] ?? {}
}

export interface View {
  row: UpdateRow
  /** What the row shows under its name (`rowShows`). */
  shows: ReturnType<typeof rowShows>
  /** The container's notice, when it shows one in place of the page. */
  notice: ReturnType<typeof noticeOf> | null
  /** The modules list's "needs you" sentence (`attention`). */
  attention: string | null
}

function presenceOf(world: World) {
  const proc = world.proc
  const answering = proc !== null
  return {
    id: MODEL_ID,
    name: NAME,
    at: URL_,
    dir: INSTALLED,
    reached: reached(world),
    condition: answering ? ('ready' as const) : ('silent' as const),
    line: world.stranger ? `Something is answering at ${URL_}, but it is not a module.` : `${NAME} is not running at ${URL_}.`,
    ...(proc?.ours ? { run: 1 } : {}),
    ...(world.settings.keep ? { keep: true as const } : {}),
    ...(world.asleep && !answering && !world.stranger ? { lifecycle: 'asleep' as const } : {}),
    ...(world.stoppedByPerson ? { stopped: true } : {}),
  }
}

export async function viewOf(world: World): Promise<View> {
  const reading = readingOf(world)
  const row = moduleRow(reading, world.outcome, null, world.settings.pinned ? { containers: 1, versions: ['v1.0.0'] } : undefined, await toldOfWorld(world))
  const shows = rowShows(row, world.outcome, reading)
  const presence = presenceOf(world)
  const notice =
    presence.condition === 'silent'
      ? noticeOf({ kind: 'notice', condition: 'silent', line: presence.line, asleep: presence.lifecycle === 'asleep' } as never, {})
      : null
  return { row, shows, notice, attention: attention(presence as never) }
}

/* ---------------- the presses, each offered by the code that draws it ---------------- */

export type Press =
  | 'row:retry'
  | 'row:anyway'
  | 'row:update'
  | 'notice:start'
  | 'notice:restart'
  | 'list:start'
  | 'list:stop'
  | 'menu:restart-module'

export async function offered(world: World): Promise<Press[]> {
  const view = await viewOf(world)
  const presses: Press[] = []
  for (const one of rowPresses(view.row, view.shows, world.outcome)) {
    if (one === 'retry') presses.push('row:retry')
    if (one === 'anyway') presses.push('row:anyway')
    if (one === 'update') presses.push('row:update')
  }
  if (view.notice?.offer === 'start') presses.push('notice:start')
  if (view.notice?.offer === 'restart' || view.notice?.offer === 'retry-restart') presses.push('notice:restart')
  const presence = presenceOf(world)
  const control = runControl(presence as never)
  if (control?.kind === 'start') presses.push('list:start')
  if (control?.kind === 'stop') presses.push('list:stop')
  if (restartable(presence as never).ok) presses.push('menu:restart-module')
  return presses
}

export interface Pressed {
  world: World
  /** The server said no: nothing was done, and `why` is what the person reads. */
  refused: boolean
  why?: string
}

async function json(response: Response): Promise<{ ok?: boolean; why?: string; kept?: boolean; armed?: { token: string } }> {
  return (await response.json()) as never
}

/** `/host/start` (the Start every container has, and the Updates row's retry): `startOnce` → `restart`. */
async function startPress(world: World, onRow: boolean): Promise<Pressed> {
  const came = await restartIn({ ...world, stoppedByPerson: false })
  if (!came.ok) {
    const failed = { why: came.why, detail: [], ...(came.kept ? { kept: true } : {}), ...(came.external ? { external: true } : {}) }
    return { world: { ...world, said: refusalKey(came.why), ...(onRow ? { outcome: restartOutcome(failed) } : {}) }, refused: true, why: came.why }
  }
  return { world: { ...came.world, said: null, ...(onRow ? { outcome: restartOutcome(null) } : { outcome: null }) }, refused: false }
}

/** "Restart anyway" (now "Restart now"), both presses, through the real `anywayDesk`. */
async function anywayPress(world: World, onRow = true): Promise<Pressed> {
  let after: World | null = null
  const live: Live = { world, killed: false }
  const desk = anywayDesk({
    registration: async () => registrationOf(world),
    startable: () => ({ ok: true, run: RUN }),
    busy: () => false,
    reached: async () => reached(world),
    world: anywayWorld(live),
    arms: new Arms(),
    restart: async (_id, _registration, _run, armed) => {
      /* "Restart now" reads the copy for a waiting release too (`ReleaseWaits.pressed`). */
      const came = await restartIn({ ...world, releaseHeld: world.releaseHeld || world.updateWaiting }, { anyway: armed })
      if (!came.ok) return { ok: false, why: came.why }
      after = came.world
      return { ok: true, answered: true, detail: [], presence: { condition: 'ready' } }
    },
  })
  const post = (body: unknown) =>
    desk.route(new Request('http://host/host/restart-anyway', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), new URL('http://host/host/restart-anyway'))
  const refused = (why: string, kept: boolean): Pressed => ({
    world: { ...world, said: refusalKey(why), ...(onRow ? { outcome: { kind: 'failed' as const, why, retry: true, ...(kept ? { kept: true } : {}) } } : {}) },
    refused: true,
    why,
  })
  const armed = await json((await post({ module: MODEL_ID, press: 'arm' })) as Response)
  if (!armed.ok || !armed.armed) return refused(armed.why ?? 'not armed', armed.kept === true)
  const confirmed = await json((await post({ module: MODEL_ID, press: 'confirm', token: armed.armed.token })) as Response)
  if (!confirmed.ok || !after) return refused(confirmed.why ?? 'not restarted', confirmed.kept === true)
  return { world: { ...(after as World), said: null, ...(onRow ? { outcome: restartOutcome(null) } : {}) }, refused: false }
}

/** "Restart module" (the Container menu, and the notice's Restart), through the real `restartModuleDesk`. */
async function restartModulePress(world: World): Promise<Pressed> {
  let after: World | null = null
  const desk = restartModuleDesk({
    registration: async () => registrationOf(world),
    startable: () => ({ ok: true, run: RUN }),
    busy: () => false,
    held: () => world.proc?.ours === true,
    reached: async () => reached(world),
    restart: async () => {
      const came = await restartIn({ ...world, stoppedByPerson: false }, { heldOnly: true })
      if (!came.ok) return { ok: false, why: came.why, ...(came.kept ? { kept: true } : {}) }
      after = came.world
      return { ok: true, answered: true, detail: [], presence: {} }
    },
  })
  const out = await desk.run(MODEL_ID)
  if (!out.body.ok || !after) {
    const why = out.body.ok ? 'not restarted' : out.body.why
    return { world: { ...world, said: refusalKey(why) }, refused: true, why }
  }
  return { world: { ...(after as World), said: null }, refused: false }
}

/** "Stop" in the modules list, through the real `stopModuleDesk`. */
async function stopPress(world: World): Promise<Pressed> {
  let after: World | null = null
  const desk = stopModuleDesk({
    registration: async () => registrationOf(world),
    busy: () => false,
    held: () => world.proc?.ours === true,
    reached: async () => reached(world),
    stop: async () => {
      after = { ...world, proc: null, stoppedByPerson: true, said: null }
    },
  })
  const response = (await desk.route(
    new Request('http://host/host/stop-module', { method: 'POST', body: JSON.stringify({ module: MODEL_ID }), headers: { 'content-type': 'application/json' } }),
    new URL('http://host/host/stop-module'),
  )) as Response
  const body = await json(response)
  if (!body.ok || !after) return { world: { ...world, said: refusalKey(body.why ?? '') }, refused: true, why: body.why ?? '' }
  return { world: after, refused: false }
}

export async function press(world: World, one: Press): Promise<Pressed> {
  switch (one) {
    case 'row:retry':
      return startPress(world, true)
    case 'row:anyway':
      return anywayPress(world)
    case 'row:update':
      return { world: await updateIn(world), refused: false }
    case 'notice:start':
    case 'list:start':
      return startPress(world, false)
    case 'notice:restart':
    case 'menu:restart-module':
      /* A kept module's Restart module is Restart anyway's arm and confirm (`askRestart` with `kept`). */
      return world.settings.keep && reached(world) ? anywayPress(world, false) : restartModulePress(world)
    case 'list:stop':
      return stopPress(world)
  }
}

/* ---------------- the refusals, and the way out of each ---------------- */

/* ---------------- the walk, and the rules ---------------- */

/** A state the page shows as needing the person: a red row, a "needs you" sentence, or a notice that is not sleep or a person's own Stop. */
export async function needsPerson(world: World): Promise<boolean> {
  const view = await viewOf(world)
  if (view.shows === 'failed' || view.shows === 'previous' || view.attention !== null) return true
  return view.notice !== null && !world.asleep && !world.stoppedByPerson
}

export async function healthy(world: World): Promise<boolean> {
  const p = world.proc
  return p !== null && p.where === 'installed' && p.current && !world.stranger && !(await needsPerson(world))
}

export type Finding =
  /** (a) shown as needing the person, and nothing is offered. */
  | { rule: 'no-action'; state: string }
  /** (c) offered, and refused in that state. */
  | { rule: 'refused'; state: string; press: Press; why: string }
  /** (b) pressed, and what it leads to neither gets healthy nor names the person's own act. */
  | { rule: 'dead-end'; state: string; press: Press; to: string }
  /** A process from a superseded install runs, and nothing on the page says so. */
  | { rule: 'silent-superseded'; state: string }
  /** The row says it updated while the release is still waiting: Update is hidden behind a claim that is not true. */
  | { rule: 'false-updated'; state: string }

export function describe(world: World): string {
  const s = world.settings
  const p = world.proc
  const parts = [
    `keep=${s.keep}`,
    `auto=${s.autoUpdate}`,
    `agent=${s.agentRestart}`,
    `build=${s.statesBuild}`,
    `pinned=${s.pinned}`,
    p ? `proc=${p.where}${p.ours ? '/ours' : '/inherited'}${p.current ? '' : '/old'}` : 'proc=none',
    world.stranger ? 'stranger' : '',
    world.asleep ? 'asleep' : '',
    world.stoppedByPerson ? 'stopped' : '',
    world.crashed ? 'crashed' : '',
    world.updateWaiting ? 'update-waiting' : '',
    world.releaseHeld ? 'release-held' : '',
    world.outcome ? `row=${world.outcome.kind}${'kept' in world.outcome && world.outcome.kept ? '/kept' : ''}` : '',
    world.leftBehind ? 'left-behind' : '',
    world.said ? `said=${world.said}` : '',
  ]
  return parts.filter(Boolean).join(' ')
}

function keyOf(world: World): string {
  return describe(world)
}

export const EVENTS: readonly EventName[] = [
  'publish',
  'auto-update',
  'host-restart',
  'app-relaunch',
  'crash',
  'stranger-takes-port',
  'stranger-leaves',
  'own-copy-started',
  'sleep',
  'kehikko-opened',
  'agent-restart',
]

/** Every combination of the person's settings, each starting installed and running. */
export function starts(): World[] {
  const out: World[] = []
  for (const keep of [false, true])
    for (const autoUpdate of [false, true])
      for (const agentRestart of ['never', 'always'] as const)
        for (const statesBuild of [false, true])
          for (const pinned of [false, true])
            out.push({
              settings: { keep, autoUpdate, agentRestart, statesBuild, pinned },
              proc: { where: 'installed', ours: true, current: true },
              stranger: false,
              asleep: false,
              stoppedByPerson: false,
              crashed: false,
              updateWaiting: false,
              releaseHeld: false,
              outcome: null,
              leftBehind: null,
              said: null,
            })
  /* An app updated to this version while a kept module still runs from the generation an older host's
     update moved aside — the Terminal of the report, as it is on a machine today. */
  for (const one of [...out]) {
    if (!one.settings.keep) continue
    out.push({ ...one, proc: { where: 'previous', ours: false, current: false } })
    out.push({ ...one, proc: { where: 'previous', ours: false, current: false }, updateWaiting: true })
  }
  return out
}

/** Every state reachable by events and presses, breadth first, to `depth` steps. */
export async function explore(depth = 6, from: World[] = starts()): Promise<Map<string, World>> {
  const seen = new Map<string, World>()
  let frontier = from
  for (const one of frontier) seen.set(keyOf(one), one)
  for (let step = 0; step < depth && frontier.length; step++) {
    const next: World[] = []
    for (const world of frontier) {
      const successors: World[] = []
      for (const event of EVENTS) {
        const after = await eventIn(world, event)
        if (after) successors.push(after)
      }
      for (const one of await offered(world)) successors.push((await press(world, one)).world)
      for (const after of successors) {
        const key = keyOf(after)
        if (!seen.has(key)) {
          seen.set(key, after)
          next.push(after)
        }
      }
    }
    frontier = next
  }
  return seen
}

/**
 * Whether the person can get from `world` to a healthy one by what they are offered and by the acts
 * of their own a sentence they were shown names — no event, no luck. Bounded by `depth` presses.
 */
async function resolvable(world: World, depth = 4, seen = new Set<string>()): Promise<boolean> {
  if (await healthy(world)) return true
  if (depth === 0) return false
  const key = keyOf(world)
  if (seen.has(key)) return false
  seen.add(key)
  for (const one of await offered(world)) {
    const out = await press(world, one)
    if (await resolvable(out.world, depth - 1, seen)) return true
  }
  const named = REFUSALS.find((one) => one.key === world.said)?.out
  if (named && typeof named === 'object' && 'person' in named) {
    const after = personActIn(world, named.person)
    if (after && (await resolvable(after, depth - 1, seen))) return true
  }
  return false
}

/** Every finding in every state `explore` reaches. */
export async function check(states: Map<string, World>): Promise<Finding[]> {
  const findings: Finding[] = []
  for (const [state, world] of states) {
    const presses = await offered(world)
    const view = await viewOf(world)
    if (world.proc && world.proc.where !== 'elsewhere' && (!world.proc.current || world.proc.where !== 'installed')) {
      if (view.shows !== 'failed' && view.shows !== 'previous' && view.attention === null) findings.push({ rule: 'silent-superseded', state })
    }
    if (view.shows === 'updated' && world.updateWaiting && !world.settings.pinned) findings.push({ rule: 'false-updated', state })
    if (!(await needsPerson(world))) continue
    /* Nothing to press is right only where what was said names the person's own act (`REFUSALS`). */
    const named = REFUSALS.find((one) => one.key === world.said || one.key === refusalKey(view.row.reason ?? ''))?.out
    const namesAct = typeof named === 'object' && named !== null && 'person' in named
    if (presses.length === 0 && !namesAct) findings.push({ rule: 'no-action', state })
    for (const one of presses) {
      const out = await press(world, one)
      if (out.refused) findings.push({ rule: 'refused', state, press: one, why: out.why ?? '' })
      if (!(await resolvable(out.world))) findings.push({ rule: 'dead-end', state, press: one, to: keyOf(out.world) })
    }
  }
  return findings
}
