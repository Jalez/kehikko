import type { AppUpdateStatus } from './appUpdate.ts'
import { STARTED_OUTSIDE } from './restartModule.ts'
import { goesByItself, waitSaid, type AutoWait, type Live } from '../shared/autoUpdates.ts'
import { fromSourceSaid, preparingSaid, unbuiltSaid, type BuildTold } from './moduleBuilds.ts'
import { releaseSaid, releaseVersion, type ModuleRelease } from '../shared/moduleReleases.ts'
import { hasUpdate, isCheckout, runsReleases, type Outcome, type Phase, type PinCount, type Preview, type Reading } from './updates.ts'

/**
 * One update system: the desktop app's own updater and the module checkouts,
 * read into the same rows with the same states, so the Updates menu and the
 * header indicator say one thing about both. Pure functions only; the
 * component in `canvas/Updates.tsx` feeds them.
 *
 * The states, shared by every row:
 *
 * | state       | app (engine)              | module (checkout)                         |
 * | ----------- | ------------------------- | ----------------------------------------- |
 * | `unknown`   | `idle`: not checked yet   | —                                         |
 * | `checking`  | `checking`                | — (a module check is the whole panel's)   |
 * | `uptodate`  | `uptodate`                | level, or just updated with nothing to do |
 * | `available` | — (the engine downloads at once) | behind, and an update would go ahead |
 * | `updating`  | `downloading` (with %), `installing` | the fast-forward, an install, or the restart |
 * | `ready`     | `ready`: restart to update | — (a module is restarted by its update)  |
 * | `reopen`    | —                         | the HOST's own server changed: restart the host |
 * | `failed`    | `failed` + its error      | unreadable, unreachable, an update failed, or left on old code |
 * | `blocked`   | —                         | behind, but refused: uncommitted changes… |
 * | `pinned`    | —                         | containers are pinned to a tagged version |
 * | `scheduled` | —                         | the switch takes it when it is off screen, stops, or its download is ready (`goesByItself`) |
 * | `previous`  | —                         | updated, but kept running on the version before: restart to update |
 */
export type UpdateState =
  | 'unknown'
  | 'checking'
  | 'uptodate'
  | 'available'
  | 'updating'
  | 'ready'
  | 'reopen'
  | 'failed'
  | 'blocked'
  | 'pinned'
  /** The automatic check saw new commits on the remote of a checkout somebody edits, and fetched nothing. */
  | 'waiting'
  /** "Keep modules up to date automatically" takes it once it is off screen or stops: nothing for a person to press. */
  | 'scheduled'
  /**
   * Updated, and kept running (its registration says to keep it) on the version before the update —
   * its process still runs from `installed/.previous/<id>`. Not a failure: nothing went wrong, a
   * restart is all it waits for, and its one button is "Restart now".
   */
  | 'previous'

export interface UpdateRow {
  /** `app`, `host`, or the module's registration id. */
  id: string
  source: 'app' | 'module'
  name: string
  /** The running version: the app's semver, or a checkout's short commit. */
  current: string | null
  state: UpdateState
  /** What is coming: the app version being downloaded or waiting. */
  version: string | null
  /** 0..1 while downloading, null when unknown or not downloading. */
  progress: number | null
  /** Why it failed or is blocked, or what a restart is for. */
  reason: string | null
  /** For a module that is behind: how many commits. */
  behind: number
  /** What `updating` is doing, for the words. */
  activity: 'downloading' | 'installing' | 'updating' | 'applying' | 'preparing' | 'restarting' | null
  /** A failed module can be started again from its row. */
  retry?: boolean
  /** What that button says, when "Try again" is not it: nothing was tried on a module that is only running old code. */
  retryWord?: string
  /** It is running and its registration says to keep it, so the retry is refused: "Restart anyway" is offered beside it. */
  anyway?: boolean
  /** A restart ends live shells or sessions in it: its "Restart now" says so (`restartNowWord`). */
  holds?: boolean
  /** An installed module's releases: which it runs, and the one an update moves it to. See `moduleReleases.ts`. */
  release?: ModuleRelease
  /** Its build did not finish, so it runs from source: the line that says so (`fromSourceSaid`). */
  fromSource?: string
  /** Why the automatic update waits: "Terminal updates when its sessions end" (`waitSaid`). */
  autoSaid?: string
  /** That wait is a failed automatic update, said as a failure is. */
  autoFailed?: boolean
  /** What a restart of it would end now, when its module could say (`AutoWait.live`). */
  live?: Live
}

/** What the server says about one module beyond its checkout. See `Check.progress` and `Check.stale`. */
export interface Told {
  phase?: Phase
  stale?: string
  /** Its own build identity says its server is behind its checkout: the server's sentence, shown as it is. */
  older?: string
  /** It is running, and its registration says to keep it. */
  kept?: boolean
  /** A restart ends live shells or sessions in it (`holdsShells`, from its manifest). */
  holds?: boolean
  /** Its copy is being built, or its build did not finish (`moduleBuilds.ts`). */
  build?: BuildTold
  /** Why "Keep modules up to date automatically" has not put its update in place yet (`autoUpdates.ts`). */
  auto?: AutoWait
  /** Kept, and answered by a copy this host can neither hold nor prove: somebody's own (`keptAndRunning`). */
  outside?: boolean
}

export const APP_ROW_ID = 'app'

/** The app's row, or null when there is no engine or it never checks. */
export function appRow(status: AppUpdateStatus | null): UpdateRow | null {
  if (!status || !status.enabled) return null
  const base: UpdateRow = {
    id: APP_ROW_ID,
    source: 'app',
    name: 'Kehikot app',
    current: status.current,
    state: 'unknown',
    version: status.version,
    progress: null,
    reason: null,
    behind: 0,
    activity: null,
  }
  switch (status.state) {
    case 'idle':
      return base
    case 'checking':
      return { ...base, state: 'checking' }
    case 'uptodate':
      return { ...base, state: 'uptodate', version: null }
    case 'downloading':
      return { ...base, state: 'updating', activity: 'downloading', progress: clamp(status.progress) }
    case 'installing':
      return { ...base, state: 'updating', activity: 'installing' }
    case 'ready':
      return { ...base, state: 'ready' }
    case 'failed':
      return { ...base, state: 'failed', reason: status.error ?? 'the update did not finish, and the app did not say why' }
  }
}

/**
 * Why the switch has not taken a module's update yet, said beside whatever else is true of its row.
 * `until: 'app'` is the release that needs a newer Kehikot: the row says that once, with the release (`needsNewerSaid`).
 */
function sayAutoWait(row: UpdateRow, wait: AutoWait | undefined): void {
  if (!wait || wait.until === 'app') return
  row.autoSaid = waitSaid(row.name, wait)
  if (wait.until === 'retry') row.autoFailed = true
  if (wait.live) row.live = wait.live
}

/**
 * A module checkout's row, given what was just done to it.
 *
 * `pins` is how many containers pin this module to a version. Such a module
 * is `pinned` where it would otherwise be up to date, available or blocked:
 * those containers run the tag they were pinned to, and a new commit on the
 * checkout is not something they are waiting for — so the header does not
 * count it. Updating the checkout is still offered in the panel, for the
 * containers that run latest.
 */
export function moduleRow(
  reading: Reading,
  outcome: Outcome | null | undefined,
  /** What the update running on it has reached, or null when none is. */
  running: Phase | null,
  pins?: PinCount,
  told: Told = {},
): UpdateRow {
  const base: UpdateRow = {
    id: reading.id,
    source: 'module',
    name: reading.name,
    current: null,
    state: 'uptodate',
    version: null,
    progress: null,
    reason: null,
    behind: 0,
    activity: null,
  }
  if (!isCheckout(reading)) return { ...base, state: 'failed', reason: reading.error }
  const release = reading.release
  const row: UpdateRow = {
    ...base,
    current: release?.installed ? releaseVersion(release.installed) : reading.commit,
    behind: reading.behind,
    ...(release ? { release } : {}),
    ...(release?.target ? { version: releaseVersion(release.target) } : {}),
  }
  /* This page's own press first, then what the server says is still running —
     which is all a page that reloaded mid-update has. */
  const phase = running ?? told.phase ?? (told.build?.state === 'preparing' ? 'preparing' : null)
  if (phase) return { ...row, state: 'updating', activity: phase }
  /* Not a failure of anything a person did: it works, from source. Said beside whatever else is true. */
  if (told.build?.state === 'failed') row.fromSource = fromSourceSaid(reading.name)
  if (told.build?.state === 'unbuilt') row.fromSource = unbuiltSaid(reading.name, told.build.built)
  sayAutoWait(row, told.auto)
  /* This page's own press found nothing to put in place yet: the same state, until the release is in. */
  if (outcome?.kind === 'waiting' && hasUpdate(reading)) return { ...row, state: 'scheduled', reason: outcome.note, autoSaid: outcome.note }
  if (told.holds) row.holds = true
  /* "Restart now" only while the server says it is kept AND running now (`told.kept`): a press this page
     remembers is about the moment it was made, and a kept module that has since stopped is started by
     Try again, which "Restart now" would refuse ("not running now"). */
  /* Somebody's own copy answers: every restart from here is refused, so none is offered; the sentence names their act. */
  if (told.outside === true) return { ...row, state: 'failed', reason: STARTED_OUTSIDE }
  const runsNow = told.kept === true
  if (outcome?.kind === 'failed' && outcome.previous === true && runsNow) return { ...row, state: 'previous', reason: previousSaid(reading.name, row.holds === true), anyway: true }
  if (outcome?.kind === 'failed') {
    return { ...row, state: 'failed', reason: outcome.why, retry: outcome.retry === true, ...(outcome.retry === true && outcome.kept === true && runsNow ? { anyway: true } : {}) }
  }
  if (outcome?.kind === 'updated') {
    /* Only the host's own checkout can be left needing a restart. */
    return outcome.restart === 'host' ? { ...row, state: 'reopen', reason: outcome.note } : { ...row, state: 'uptodate', reason: outcome.note }
  }
  /* Left on old code — unless there is something newer to take, which is the
     better thing to offer: an update restarts it, or says again why it cannot. */
  const anyway = told.kept === true ? { anyway: true } : {}
  /* Kept running through its update: it runs the version before, and a restart is all it waits for. Not red. */
  /* Before an update waiting: pressing Update on a kept module that runs only holds it, and "Restart now" puts it in. */
  if (told.kept === true && (told.older || told.stale)) {
    return { ...row, state: 'previous', reason: previousSaid(reading.name, told.holds === true), anyway: true }
  }
  if (told.older && !hasUpdate(reading)) return { ...row, state: 'failed', reason: told.older, retry: true, retryWord: 'Restart', ...anyway }
  if (told.stale && !hasUpdate(reading)) return { ...row, state: 'failed', reason: told.kept === true ? keptNote(reading.name) : staleNote(told.stale), retry: true, ...anyway }
  if (pins && pins.containers > 0) {
    return {
      ...row,
      state: 'pinned',
      version: pins.versions.join(', '),
      reason: `${pins.containers} container${pins.containers === 1 ? '' : 's'} pinned to ${pins.versions.join(', ')}`,
    }
  }
  if (hasUpdate(reading)) {
    /* The switch puts it in place once it is off screen or stops: not a press waiting for anybody. */
    if (reading.blocked === null && told.auto && goesByItself(told.auto)) {
      return { ...row, state: 'scheduled', reason: row.autoSaid ?? null }
    }
    return reading.blocked === null ? { ...row, state: 'available' } : { ...row, state: 'blocked', reason: reading.blocked }
  }
  if (reading.fetchFailed) return { ...row, state: 'failed', reason: `GitHub could not be reached: ${reading.fetchFailed}` }
  /* The automatic check saw the remote move and fetched nothing of a checkout somebody edits. */
  if (reading.waiting) return { ...row, state: 'waiting', reason: `New commits on ${reading.upstream ?? 'its branch'} — Check now fetches them` }
  return row
}

/**
 * The `previous` row's sentence: a module updated while it was kept running, so its process is
 * still the version before. Said as what it is and what to do, never as a failure.
 */
export function previousSaid(name: string, holds: boolean): string {
  return `${name} is running the previous version. Restart it to update${holds ? '; restarting ends the shells running in it' : ''}.`
}

/**
 * The sentence for a module that was updated and is kept running on purpose
 * (its registration says to keep it): plain, with no mention of registrations.
 * Restarting it ends the shells (or sessions) running in it.
 */
export function keptNote(name: string): string {
  return `${name} was updated, but it's kept running so your open shells aren't cut off. Restart it when you're ready; restarting ends the shells running in it.`
}

/**
 * The sentence for a module that was updated and that this host could not
 * restart. "May", because the host cannot see which code a running process
 * holds: a module whose Vite restarts in-process on a config change is on the new code with the same pid, and one whose dependencies
 * moved is not. A build identity settles it — see `server/modules/stale.ts`.
 */
export function staleNote(why: string): string {
  return `Updated, but it wasn't restarted, so it may still be the old version: ${why}`
}

/**
 * The sentence a module's row ends on after an update — `ModuleOutcome` in
 * `server/supervisor/moduleUpdate.ts` has what each one means. Never a request to restart it.
 */
export function moduleNote(module: { ran: 'page' | 'restarted' | 'started' | 'idle' }): string {
  switch (module.ran) {
    case 'page':
      return 'Updated. Only its page changed, so it reloads by itself.'
    case 'restarted':
      /* Said because the restart is the host's doing and takes with it whatever
         the module held only in its process — a terminal's shell. */
      return 'Updated and restarted; anything it was running was ended.'
    case 'started':
      return 'Updated and running.'
    case 'idle':
      return "Updated. It isn't running right now; you'll get the new version next time you open a kehikko that uses it."
  }
}

/** A module row's "Updated" badge's tooltip: the update's sentence, naming the release it moved to when there is one. */
export function updatedTip(note: string, version: string | null): string {
  return version ? note.replace(/^Updated\b/, `Updated to ${version}`) : note
}

/**
 * The release notes the app's row offers: the version it runs, and the one on
 * its way while it downloads, installs or waits for a restart. Empty for a
 * module's row, and for an app that names no version.
 */
export function appNotes(row: UpdateRow): { version: string; label: string; pending: boolean }[] {
  if (row.source !== 'app') return []
  const out: { version: string; label: string; pending: boolean }[] = []
  if (row.current) out.push({ version: row.current, label: "What's new", pending: false })
  if (row.version && row.version !== row.current && (row.state === 'updating' || row.state === 'ready')) {
    out.push({ version: row.version, label: `Kehikot ${row.version} — what's new`, pending: true })
  }
  return out
}

/** What the kept module's second restart button says on its two presses (it was "Restart anyway"). The second is the one that stops the module. */
export const RESTART_ANYWAY = 'Restart now'
/**
 * A module whose manifest says it holds live sessions (`holdsShells`): restarting it ends the shells
 * or agent sessions in it, and the button says so. The next open of a place resumes a conversation.
 */
export function restartNowWord(row: Pick<UpdateRow, 'holds'>): string {
  return row.holds ? 'Restart now (ends its shells)' : RESTART_ANYWAY
}
export const RESTART_ANYWAY_ARMED = 'Press again to restart'

/**
 * What a module's row in the Updates panel shows under its name, and the presses it offers there.
 * The row (`RowAction` in `canvas/UpdateRow.tsx`) draws exactly this, and the lifecycle model
 * (`test/lifecycle/model.ts`) presses exactly this — so a button is never drawn that the
 * model has not checked, and the model never checks a button the row does not draw.
 *
 *  - `running`: an update or a restart under way; Cancel while an update can still be.
 *  - `previous`: kept running on the version before its update; "Restart now" is its one press.
 *  - `updated`: what the update came to; `restart-host` for the host's own checkout.
 *  - `failed`: why, and `retry` ("Try again", or `retryWord`), and `anyway` beside it for a kept module.
 *  - `update`: behind, and nothing stands in the way.
 *  - `blocked`: behind, and refused for a reason that is the person's (uncommitted changes): said, no press.
 *  - `step-back`: a release to go back to was asked for.
 */
export type RowShows = 'running' | 'previous' | 'updated' | 'failed' | 'update' | 'blocked' | 'step-back' | null
export type RowPress = 'cancel' | 'restart-host' | 'retry' | 'anyway' | 'update' | 'step-back'

export function rowShows(
  row: UpdateRow,
  outcome: Outcome | null | undefined,
  reading: { behind: number; blocked: string | null; release?: unknown },
  how: { retrying?: boolean; stepBack?: boolean } = {},
): RowShows {
  if (row.state === 'updating' || how.retrying) return 'running'
  const waits = hasUpdate(reading as Parameters<typeof hasUpdate>[0])
  /* Never over a release still waiting: a restart that did not put it in is not "updated". */
  if (outcome?.kind === 'updated' && !(waits && reading.blocked === null)) return 'updated'
  if (row.state === 'previous') return 'previous'
  if (row.state === 'failed' && (outcome?.kind === 'failed' || row.retry)) return 'failed'
  if (waits && reading.blocked === null) return 'update'
  if (waits) return 'blocked'
  if (how.stepBack) return 'step-back'
  return null
}

/** The presses a row offers in what it shows (`rowShows`). */
export function rowPresses(
  row: UpdateRow,
  shows: RowShows,
  outcome: Outcome | null | undefined,
  how: { cancellable?: boolean; retrying?: boolean; hostRestart?: boolean } = {},
): RowPress[] {
  switch (shows) {
    case 'running':
      return how.cancellable && !how.retrying ? ['cancel'] : []
    case 'updated':
      return outcome?.kind === 'updated' && how.hostRestart ? ['restart-host'] : []
    case 'previous':
      return ['anyway']
    case 'failed':
      /* A kept module that is running refuses the ordinary restart every time: only "Restart now" then. */
      return row.retry ? (row.anyway ? ['anyway'] : ['retry']) : []
    case 'update':
      return ['update']
    case 'step-back':
      return ['step-back']
    default:
      return []
  }
}

/** Every row: the app first (when there is one), then the modules in the order given. */
export function updateRows(
  app: AppUpdateStatus | null,
  checkouts: readonly Reading[],
  outcomes: Readonly<Record<string, Outcome>>,
  /** The checkouts this page is updating right now, and how far each has got: one, or several by id. */
  running: { id: string; phase: Phase } | Readonly<Record<string, Phase>> | null,
  pins: Readonly<Record<string, PinCount>> = {},
  told: Readonly<Record<string, Told>> = {},
): UpdateRow[] {
  const first = appRow(app)
  const modules = checkouts.map((one) =>
    moduleRow(
      one,
      outcomes[one.id],
      runningPhase(running, one.id),
      Object.hasOwn(pins, one.id) ? pins[one.id] : undefined,
      Object.hasOwn(told, one.id) ? told[one.id] : undefined,
    ),
  )
  return first ? [first, ...modules] : modules
}

function runningPhase(running: { id: string; phase: Phase } | Readonly<Record<string, Phase>> | null, id: string): Phase | null {
  if (!running) return null
  /* One `{ id, phase }`, or a record by module id (no module is called `id` or `phase`). */
  if (typeof running.id === 'string' && typeof running.phase === 'string') return running.id === id ? (running.phase as Phase) : null
  return Object.hasOwn(running, id) ? ((running as Record<string, Phase>)[id] ?? null) : null
}

export interface Indicator {
  label: string
  tone: 'busy' | 'action' | 'info' | 'error'
}

/**
 * The header's one line about all of it, or null when there is nothing to say.
 * The most pressing thing wins: something moving, then something waiting on a
 * restart, then how many updates can be taken, then an app update that failed.
 * A module that could not reach GitHub, or that is behind but blocked, does not
 * reach the header: the first is usually being offline, the second is somebody's
 * working tree, and neither is anything a click on the header could fix.
 *
 * "Restart to update" is the desktop app's update and nothing else. A module
 * never asks for a restart — its update does that — and the host's own
 * checkout, which only a development host has, says "Restart the host".
 */
export function indicator(rows: readonly UpdateRow[]): Indicator | null {
  const app = rows.find((one) => one.source === 'app') ?? null
  if (app?.state === 'updating') {
    const what = kehikot(app.version)
    if (app.activity === 'installing') return { label: `Installing ${what}`, tone: 'busy' }
    const percent = app.progress === null ? '' : ` · ${Math.round(app.progress * 100)}%`
    return { label: `Downloading ${what}${percent}`, tone: 'busy' }
  }
  const moving = rows.find((one) => one.source === 'module' && one.state === 'updating')
  if (moving) {
    if (moving.activity === 'preparing') return { label: preparingSaid(moving.name), tone: 'busy' }
    return { label: `${moving.activity === 'restarting' ? 'Restarting' : 'Updating'} ${moving.name}`, tone: 'busy' }
  }
  if (app?.state === 'ready') return { label: RESTART_TO_UPDATE, tone: 'action' }
  if (rows.some((one) => one.state === 'reopen')) return { label: RESTART_THE_HOST, tone: 'action' }
  const available = rows.filter((one) => one.state === 'available').length
  if (available) return { label: `${available} update${available === 1 ? '' : 's'}`, tone: 'info' }
  if (app?.state === 'failed') return { label: 'Update failed', tone: 'error' }
  return null
}

/** The desktop app has an update downloaded: the one thing these words mean. */
export const RESTART_TO_UPDATE = 'Restart to update'
/** The host's own checkout moved under a running server. */
export const RESTART_THE_HOST = 'Restart Kehikot'

/** One row's state in words, the same words for the app and a module. */
export function stateText(row: UpdateRow): string {
  switch (row.state) {
    case 'unknown':
      return 'Not checked yet'
    case 'checking':
      return 'Checking…'
    case 'uptodate':
      return row.release && !row.reason ? capital(releaseSaid(row.release)) : 'Up to date'
    case 'available':
      if (row.source === 'app') return `${kehikot(row.version)} is available`
      if (row.release && runsReleases(row)) return releaseSaid(row.release)
      return `${row.behind} new commit${row.behind === 1 ? '' : 's'}`
    case 'updating':
      if (row.activity === 'installing') return row.source === 'app' ? `Installing ${row.version ?? 'the update'}…` : 'Installing what changed…'
      if (row.activity === 'downloading') {
        return `Downloading ${row.version ?? 'the update'}${row.progress === null ? '…' : ` · ${Math.round(row.progress * 100)}%`}`
      }
      if (row.activity === 'restarting') return 'Restarting…'
      if (row.activity === 'preparing') return preparingSaid(row.name)
      return 'Updating…'
    case 'ready':
      return `${kehikot(row.version)} is ready — restart to update`
    case 'reopen':
      return 'Updated. Restart Kehikot to use it.'
    case 'failed':
      return `Failed: ${row.reason ?? 'no reason given'}`
    case 'blocked':
      return `Not updated automatically: ${row.reason ?? 'no reason given'}`
    case 'waiting':
      return row.reason ?? 'New commits — Check now fetches them'
    case 'scheduled':
      return row.reason ?? 'Updates automatically'
    case 'previous':
      return row.reason ?? 'Running the previous version. Restart it to update.'
    case 'pinned': {
      const pinned = row.reason ?? `Pinned${row.version ? ` to ${row.version}` : ''}`
      if (row.release && runsReleases(row)) return row.release.target ? `${pinned} · latest moves to ${releaseVersion(row.release.target)}` : pinned
      return row.behind > 0 ? `${pinned} · latest has ${row.behind} new commit${row.behind === 1 ? '' : 's'}` : pinned
    }
  }
}

function capital(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function kehikot(version: string | null): string {
  return version ? `Kehikot ${version}` : 'the Kehikot update'
}

function clamp(progress: number | null): number | null {
  if (progress === null || !Number.isFinite(progress)) return null
  return Math.min(1, Math.max(0, progress))
}

/**
 * What an update will do to a running module, said on its row BEFORE the
 * press — there is no separate restart to decline any more, so this is where a
 * person learns that a shell or anything else it is running will end.
 */
export function previewText(preview: Preview, live?: Live): string {
  if (live && (preview === 'restart' || preview === 'self')) {
    return `Updating now restarts it, which ends ${live.sessions === 1 ? 'the 1 session' : `the ${live.sessions} sessions`} running in it. ${live.busy} busy now.`
  }
  switch (preview) {
    case 'page':
      return 'Only its page changes; nothing is restarted.'
    case 'restart':
      return 'It will be restarted, which ends anything it is running.'
    case 'self':
      return 'It restarts itself on this change, which ends anything it is running.'
    case 'kept':
      return "It's set to stay running, so Kehikot won't restart it. Its page may still reload."
  }
}

/** One line for "Update all": which of them end what they are running, or null when none do. */
export function previewAll(names: readonly { name: string; preview: Preview | undefined }[]): string | null {
  const ending = names.filter((one) => one.preview === 'restart' || one.preview === 'self').map((one) => one.name)
  if (ending.length === 0) return null
  return `${list(ending)} will be restarted, which ends anything ${ending.length === 1 ? 'it is' : 'they are'} running.`
}

function list(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** How old a check may be before opening the Updates menu repeats it (modules and app alike). */
export const ON_FOCUS_AFTER_MS = 10 * 60_000

/**
 * What opening the Updates menu checks out loud. The modules when their last
 * check is older than the threshold; the app, through its engine, when the
 * engine is there and enabled, is not in the middle of something, and its own
 * `checkedAt` (Unix ms, null when it never has) is older than the same threshold.
 */
export function shouldCheckOnOpen(
  now: number,
  lastModuleCheck: number,
  app: AppUpdateStatus | null,
): { modules: boolean; app: boolean } {
  const busy = app !== null && ['checking', 'downloading', 'ready', 'installing'].includes(app.state)
  return {
    modules: now - lastModuleCheck > ON_FOCUS_AFTER_MS,
    app: app !== null && app.enabled && !busy && (app.checkedAt === null || now - app.checkedAt > ON_FOCUS_AFTER_MS),
  }
}
