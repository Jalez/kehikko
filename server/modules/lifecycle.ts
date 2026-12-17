import type { ModuleScope } from 'kehikot-module-protocol'

import { scopeKeeps } from '../../src/shared/scope.ts'

/**
 * When a module should be running, and when it should not.
 *
 * ## The measurement this exists because of
 *
 * Thirteen module servers on this machine, a little over a gigabyte resident,
 * all of them up all the time. The four kehikot here hold seven, five, one and
 * zero containers between them, three registered modules are on no kehikko at
 * all, and a person can look at exactly one kehikko at a time. So most of that
 * memory was serving a canvas nobody had open.
 *
 * VS Code solved the same problem with activation events — an extension
 * declares `onLanguage:python` and a person with fifty installed is running
 * eight. The equivalent sentence here is shorter and needs no new vocabulary:
 * **this module is on the kehikko I am looking at**. The host already knows
 * which kehikko each open page has (`open.ts`) and which modules are on it
 * (`canvases.ts`). Nothing had to be invented; only a policy had to be decided.
 *
 * ## The policy, in a few lines
 *
 *  - A module on a kehikko an open page is looking at is NEEDED.
 *  - A needed module that nothing answers for is STARTED, if its registration
 *    says how.
 *  - A module on ANOTHER kehikko of a project a page has open is WARM (unless
 *    the person turned "Keep this project's modules running" off): started in
 *    the background once the open kehikko's own are up, `WARM_AT_ONCE` at a
 *    time, and not stopped while it stays warm. See `toWarm`.
 *  - A module a container's scope keeps — at This computer always, at Project
 *    while a kehikko of its project is open — is NEEDED wherever its kehikko
 *    is. See "Why a container's scope may keep a module".
 *  - A module that has been neither needed nor warm for `GRACE_MS` is STOPPED —
 *    but only if this host process started it, and only if its owner has not
 *    said to keep it.
 *  - Nothing is started because it exists. Boot starts nothing.
 *
 * ## Why the grace period is five minutes
 *
 * The number is bounded from both sides and the bounds are far apart, which is
 * the only reason a single constant is honest here.
 *
 * From below: the cost of a wrong stop is a restart, and a restart of a Vite
 * dev server is one to six seconds of somebody watching a container say
 * "starting". Everything that makes a module momentarily unneeded is much
 * faster than five minutes — switching between two kehikot is a click, a page
 * reload is a second, restarting this host is ten. A grace of thirty seconds
 * would already survive all of those; five minutes survives them with two
 * orders of magnitude to spare, including a person who closes the tab to read
 * something and comes back.
 *
 * From above: the saving only arrives when the process actually exits, and a
 * person switches kehikko a handful of times an hour. An hour-long grace would
 * mean a canvas used all morning never releases anything, which is the eager
 * boot again wearing a timer. Five minutes returns the memory within a coffee
 * break and long after any plausible switch.
 *
 * It is deliberately NOT tuned to the fastest possible saving. The failure this
 * design must not have is thrashing — a module stopped and restarted while
 * somebody is working across two canvases — because that failure is loud,
 * repeated, and destroys state. Being slow to save memory is quiet and costs
 * nobody their afternoon.
 *
 * ## Why stopping is not the mirror image of starting
 *
 * Starting a program that is not running takes nothing away. Stopping one
 * destroys everything it was holding: a terminal's live shell, an editor's
 * unsaved buffer, a long-running build. The whole persistent-iframe design in
 * `Frames.tsx` exists to avoid exactly that class of loss, and a memory saving
 * that reintroduced it through the back door would be a bad trade made
 * invisibly. So stopping carries two gates that starting does not:
 *
 *  1. **The host may only stop what the host started.** See `Nursery` in
 *     `launch.ts`. Every module on this machine right now was started by hand in
 *     somebody's terminal, and their process is somebody's foreground job with a
 *     log they are reading. The host has no business killing those and, more to
 *     the point, no way to: the only thing that can be stopped is a process this
 *     host holds a pid for, because it spawned it.
 *
 *  2. **The owner may say "keep this one".** See `keep` in `registrations.ts`.
 *     Nothing this host does by itself gets past it. A person can: two
 *     presses on "Restart anyway", in the page — see `anyway.ts`.
 *
 * ## Why "keep" is a field in the REGISTRATION and not in the manifest
 *
 * This was the tempting one, and it is wrong for three separate reasons.
 *
 * A manifest field would be a protocol change — a version bump, a schema in the
 * shared package, and every module in the workspace re-released before the host
 * could rely on it. That is a large bill for one boolean.
 *
 * It would also be the wrong program saying it. A manifest is a module
 * describing ITSELF; `keep` describes what this host is permitted to do to it.
 * A module that could exempt itself from being stopped would be a module
 * granting itself a permission, and every module author's honest answer to "may
 * I be stopped?" is no. The exemption has to come from the person, in a file
 * the person wrote.
 *
 * And the registration is already where the rest of this faculty lives. The
 * argument in `launch.ts` for why `dir` cannot be a manifest field — a manifest
 * is served by a running module, and the moment you need one is the moment
 * there is none — makes `keep` its natural neighbour. Starting and stopping are
 * one capability. The file that says the host MAY run this program is the file
 * that says it may not stop it. Nothing versions, nothing coordinates, and a
 * person reads both facts in the same four-line file.
 *
 * A host-side list of names was the third option and is the worst of the three:
 * it would put the names of somebody else's modules in this repository, which
 * is the catalogue this host has spent every other decision refusing to have.
 *
 * ## Why a container's scope may keep a module
 *
 * The argument above is that an exemption must come from the person, never
 * from the module. A container's scope (protocol 2.29.0) passes that test: the
 * module only OFFERS the scopes it can work at, and the person picks one per
 * container, in its settings window, kept with the arrangement they made.
 * The module's default is only the scope a container starts at, on a kehikko
 * where the person put it, until they pick another or remove it; a module
 * whose one scope is This computer is one they placed knowing that. So
 * a container at This computer — a module about the whole machine, which
 * leaving one kehikko or one project does not make any less wanted — makes its
 * module NEEDED at all times, on any kehikko of any project: started when it
 * is not answering, like any needed module, and never stopped. One at Project
 * is needed while any kehikko of its project is open; switching project puts
 * it back on the ordinary rules. Epic, Part and Kehikko change nothing.
 *
 * A module the host has not read since it started has no scope in use to go
 * by (its default is its manifest's to say), so nothing is started at boot
 * because of a scope: "Boot starts nothing" stands, and quitting the app lets
 * go of what a scope kept. The rule is `scopeKeeps` in `src/shared/scope.ts`,
 * which the page reads too, to keep the same module's page loaded.
 *
 * ## The one thing this cannot save, and it is worth saying out loud
 *
 * The whole policy hangs on a page reporting what it has open, and a page that
 * dies without running `pagehide` never withdraws its report. `open.ts` clears
 * a report after half a day, deliberately, so that nothing has to poll — which
 * means a browser killed rather than closed can hold a kehikko's modules alive
 * for twelve hours after the screen it was on stopped existing.
 *
 * That is the right trade and it is still a real hole. The alternative is a
 * heartbeat, and a page making a request every ten seconds to say nothing has
 * changed is the cost this codebase has refused everywhere else — paid forever,
 * by every open tab, to make an uncommon failure recover faster. The failure
 * itself is benign: the modules that were running keep running, exactly as they
 * did before any of this existed.
 *
 * ## What is in this file and what is not
 *
 * Everything here is a pure function of facts and a clock. Nothing in it
 * spawns, kills, fetches or reads a disk — `server.ts` gathers the facts,
 * `launch.ts` owns the processes, and this decides. That split is what lets the
 * policy be tested exhaustively without a single process being created.
 */

/** Five minutes. The argument is above, and it is the whole of the tuning. */
export const GRACE_MS = 5 * 60 * 1000

/**
 * How long a module is described as "starting" before the host stops claiming so.
 *
 * Longer than `ANSWERS_WITHIN_MS` in `launch.ts`, because that is how long the
 * host waits before REPORTING and this is how long the word stays true on a
 * container. A dev server that is compiling for twelve seconds is starting; one
 * that has said nothing for a minute is not starting, it is failing, and the
 * container should go back to saying so with a button on it.
 */
export const STARTING_FOR_MS = 30_000

/**
 * Everything the policy is allowed to know about one registered module.
 *
 * Deliberately flat booleans rather than the objects they were derived from.
 * A policy that took a `Presence` and a `Registration` could ask them new
 * questions later, and the set of things it may consider would stop being
 * readable in one place.
 */
export interface Standing {
  id: string
  /** On a kehikko that some live page says it has open, or kept by a container's scope (`wanted`). */
  needed: boolean
  /**
   * On another kehikko of a project some live page has open, and the person
   * keeps a project's modules running: the order to start it in, lowest first
   * (the project's kehikot in their order, then each one's containers). Null
   * or absent when it is on none, or the setting is off. See `toWarm`.
   */
  warm?: number | null
  /**
   * Something answered at its address — anything at all, including a 404 or a
   * document that was not a manifest.
   *
   * Not `condition === 'ready'`, and the difference is a port collision. Three
   * different failures are spelled `silent` by `discover.ts`, and two of them
   * mean a process IS listening there. Starting a module because its neighbour
   * has taken its port would spawn a second server that cannot bind and dies,
   * every sweep, forever.
   */
  answering: boolean
  /** Its registration names a directory with an executable run.sh in it. */
  startable: boolean
  /** This host process spawned the process that is there, and still holds it. */
  ours: boolean
  /** The owner wrote `keep: true` in its registration. */
  keep: boolean
  /**
   * When it was last needed — or, for a module that has never been needed since
   * this host started it, when the host started it.
   *
   * `null` means the host has no such moment to measure from, which is every
   * module it did not start. Those can never be stopped anyway; the null is
   * there so that nothing has to invent a zero and accidentally make "never
   * seen" mean "idle since the epoch".
   */
  idleSince: number | null
  /** A start, an install, an update or a restart this host is running is still in flight. */
  starting: boolean
  /**
   * The host ran it and it stopped again without answering. Not started a
   * second time on its own: the container says what it printed and offers the
   * button, and a press, an update or the module answering clears this.
   */
  failed?: boolean
}

/**
 * Which modules to start, right now.
 *
 * Only ever a module somebody is looking at the container of. The other
 * modules of the project open are `toWarm`'s, and that is not a guess either:
 * they are on kehikot the person arranged in the project they have open, and
 * switching to one of those is a click. Nothing on no open project's kehikko
 * is ever started — a host that ran programs on a guess is the thing
 * `launch.ts` refuses in its own essay.
 */
export function toStart(standings: readonly Standing[]): string[] {
  return standings
    /* `ours` and not answering is a process this host started that is still
       running and has not bound its port — compiling, or hung. A second copy
       beside it would race it for the port. */
    .filter((s) => s.needed && !s.answering && s.startable && !s.starting && !s.failed && !s.ours)
    .map((s) => s.id)
}

/** What the open pages want running: see `wanted`. */
export interface Wanted {
  /** On a kehikko a live page has open. */
  needed: Set<string>
  /** On another kehikko of a project a live page has open, by the order to start it in. */
  warm: Map<string, number>
}

/**
 * Which modules are needed and which are warm, from the kehikot and which of
 * them live pages have open.
 *
 * Needed is the old rule, unchanged: on an open kehikko. Warm is every other
 * module on any kehikko of a project one of those is in — numbered in the
 * order of the project's kehikot (as `listCanvases` gives them) and then each
 * one's containers, so the next kehikko in the list comes first. A module on
 * both is needed, not warm. With `keep` off for a project (the person turned "Keep this
 * project's modules running" off for it) nothing of it is warm; a module on
 * kehikot of two projects is warm while either keeps it. A kehikko in no project
 * makes only itself needed: a project of null is not a project.
 *
 * A container's scope adds to needed (`scopeOf` is the scope in use for one
 * container, null when its module has not been read): at This computer its
 * module is needed whatever is open, at Project while a kehikko of its
 * project is open. See "Why a container's scope may keep a module" above.
 */
export function wanted(
  canvases: readonly { id: number; project: number | null; placements: readonly { i: string; scope?: string | null }[] }[],
  open: ReadonlySet<number>,
  keep: boolean | ((project: number) => boolean),
  scopeOf: (placement: { i: string; scope?: string | null }) => ModuleScope | null = () => null,
): Wanted {
  const needed = new Set<string>()
  const projects = new Set<number>()
  for (const canvas of canvases) {
    if (!open.has(canvas.id)) continue
    if (canvas.project !== null) projects.add(canvas.project)
    for (const placement of canvas.placements) needed.add(placement.i)
  }
  /* What a container's scope keeps is needed too, wherever its kehikko is —
     This computer always, Project while a kehikko of its project is open —
     and with "Keep this project's modules running" off as well: it is a
     choice the person made for that container. See `scopeKeeps`. */
  for (const canvas of canvases) {
    for (const placement of canvas.placements) {
      if (scopeKeeps(scopeOf(placement), canvas.project, projects)) needed.add(placement.i)
    }
  }
  const warm = new Map<string, number>()
  const keeps = typeof keep === 'function' ? keep : () => keep
  if (projects.size === 0) return { needed, warm }
  for (const canvas of canvases) {
    if (open.has(canvas.id) || canvas.project === null || !projects.has(canvas.project) || !keeps(canvas.project)) continue
    for (const placement of canvas.placements) {
      if (!needed.has(placement.i) && !warm.has(placement.i)) warm.set(placement.i, warm.size)
    }
  }
  return { needed, warm }
}

/**
 * How many of a project's other modules are started at once in the background.
 *
 * Measured: a module's dev server binds in 0.2–0.3 s and its first page load
 * transforms for 0.3–0.6 s, each a burst of CPU. Two at a time keeps a
 * project of twelve modules warm inside a few seconds without a burst of
 * twelve competing with the kehikko the person is actually looking at.
 */
export const WARM_AT_ONCE = 2

/** Whether a module is on another kehikko of an open project. */
function isWarm(s: Standing): boolean {
  return s.warm !== undefined && s.warm !== null
}

/**
 * Which of an open project's OTHER modules to start, right now, in the
 * background.
 *
 * Lowest priority, by construction: nothing while a module on the open
 * kehikko is still to be started or is starting, and at most `atOnce` warm
 * starts in flight. The order is `warm`'s — the project's kehikot in their
 * order — so the kehikko a person is likeliest to open next comes first.
 * Every gate `toStart` has applies here too: a module somebody else runs, one
 * already up, one that failed to start, or one that cannot be started is
 * never started by this.
 */
export function toWarm(standings: readonly Standing[], atOnce = WARM_AT_ONCE): string[] {
  if (toStart(standings).length > 0) return []
  if (standings.some((s) => s.needed && s.starting)) return []
  const busy = standings.filter((s) => isWarm(s) && !s.needed && s.starting).length
  const room = atOnce - busy
  if (room <= 0) return []
  return standings
    .filter((s) => isWarm(s) && !s.needed && !s.answering && s.startable && !s.starting && !s.failed && !s.ours)
    .sort((a, b) => (a.warm ?? 0) - (b.warm ?? 0) || a.id.localeCompare(b.id))
    .slice(0, room)
    .map((s) => s.id)
}

/**
 * How often the host checks whether the modules somebody is LOOKING AT are
 * still there.
 *
 * ## The fault this number exists because of
 *
 * A terminal module's server process was gone — nothing listening on its port,
 * its page saying "the connection ended" — and its container in the host still
 * showed a green light. The page re-read the registry on load, on focus, on a
 * kehikko being opened, and on an interval that ran only while something was
 * `starting`. The person was doing none of those: they were sitting still,
 * watching, with every module long since `ready`. So nothing asked again, and
 * `Presence.condition` — documented as "what the host found out by ASKING" —
 * went on reporting what had been true once.
 *
 * ## Why this is not the polling loop this host refuses
 *
 * The essays in `App.tsx` and at the top of this file refuse a particular
 * thing, and it is worth naming precisely so this can be measured against it: a
 * request per tick, per module, paid FOREVER, by a canvas NOBODY IS LOOKING AT,
 * to be told that nothing has changed. Four properties, and this check has none
 * of them.
 *
 *  - It is not per module registered. `toWatch` is scoped to `needed`, which is
 *    "on a kehikko that a live page says it has open" — five or six containers
 *    here, out of fifteen registrations, and the modules on the other three
 *    kehikot are not asked about at all.
 *  - It is not paid by a canvas nobody is looking at. `needed` is empty when no
 *    page holds a stream, and the stream ends when the browser does, so a host
 *    left running with no window makes zero of these requests. That is the same
 *    evidence the reaper already runs on; nothing new is being believed.
 *  - It is not paid by the page. The page adds no timer and no request: it is
 *    told, over the socket it already holds, and only when something actually
 *    changed. A tab open all day makes exactly as many requests as it does now.
 *  - It is not a tick per fact. Nothing is sent, and no sweep happens, unless a
 *    module's reachability came back different from what was believed.
 *
 * What is left is a server process asking half a dozen localhost ports, twice a
 * minute, while somebody has a canvas of them open. That is the same order of
 * cost as ONE focus sweep, spread over a minute — and the alternative that was
 * rejected, widening the `starting` interval to run always, is five modules
 * every 1.5 seconds, which is roughly forty times this and never stops.
 *
 * ## Why thirty seconds
 *
 * Bounded from both sides, and the bounds are far enough apart that one
 * constant is honest — the same argument `GRACE_MS` makes.
 *
 * From below: what is being detected is a process that has died. The person's
 * own recovery is a restart, and a module's dev server takes one to six seconds
 * to come back, so a check every second would shorten a thirty-second wrong
 * light to a one-second wrong light in exchange for thirty times the traffic —
 * and would still be slower than the restart it triggers. There is nothing a
 * person can do with the difference.
 *
 * From above: the host RESTARTS a needed module that is not answering, and the
 * container says "starting" while it does. A check every five minutes would
 * mean five minutes of a container claiming a program is fine while its page
 * shows a dead connection, which is the fault this is for.
 *
 * It is deliberately the number the reaper already runs at, and they share one
 * timer in `server.ts`. Two clocks in one process, thirty seconds apart in
 * phase, would be two things to reason about and one more thing to get out of
 * step for no benefit either could name.
 */
export const WATCH_EVERY_MS = 30_000

/**
 * How often the watch also asks the modules whose going is already pushed to this host.
 *
 * A module the host started is a child: its exit arrives as an event (`ended`). A module somebody else started
 * and an open kehikko has is held by a tether (`tether.ts`): its death closes the connection, and that close
 * asks at once. So on most rounds the watch does not ask either kind while it answers — that was a request per
 * module, twice a minute, to be told nothing changed (about 12 a minute with six modules placed, up to 50).
 *
 * What neither push hears is a process that is alive and hung, and another process that took the port between
 * two rounds (the build stamp). Those are what this round is for, and a page that sees its own module go quiet
 * still asks at once (`quiet` in `server/page/hostRoutes.ts`). Five minutes: the hung case is rare, the page's own
 * report is the fast path for it, and ten times fewer requests is the point.
 */
export const WATCH_PUSHED_EVERY_MS = 5 * 60_000

/**
 * Which modules to ask about, right now.
 *
 * Both directions matter, which is why this is not filtered on `answering`. A
 * module that WAS answering and has died has to lose its green light. A module
 * that was silent and has been started by hand in somebody's terminal has to
 * gain one — and that person is exactly as unlikely to alt-tab as the first.
 *
 * `starting` is excluded because a module the host has just run is already
 * being asked about, faster, by the loop in `App.tsx` that exists for it, and
 * because the answer during those seconds is "not yet" — which is what the
 * container is already saying.
 */
export function toWatch(standings: readonly Standing[]): string[] {
  return standings.filter((s) => s.needed && !s.starting).map((s) => s.id)
}

/**
 * Which modules to stop, right now.
 *
 * Read the conditions as a list of things that must ALL be true, because that
 * is what makes this safe: every one of them is a separate reason not to stop a
 * program, and the order they are written in is the order of how bad it would
 * be to get each one wrong.
 */
export function toStop(standings: readonly Standing[], now: number, grace = GRACE_MS): string[] {
  return standings
    .filter((s) => {
      /* Not ours: somebody else's process, quite possibly in a terminal they
         are watching. This is the gate that matters most and it is doubled —
         `Nursery.stop` refuses on the same fact, from the map that would have
         to hold the pid. */
      if (!s.ours) return false
      /* The owner said no. */
      if (s.keep) return false
      /* Somebody is looking at it, or at another kehikko of its project. */
      if (s.needed || isWarm(s)) return false
      /* Still coming up. Killing a module mid-start would leave a half-booted
         dev server and a container that had said "starting" and then lied. */
      if (s.starting) return false
      /* Nothing is answering there anyway; there is nothing to stop, and the
         pid we hold is a corpse. Forgetting it is `Nursery`'s job. */
      if (!s.answering) return false
      if (s.idleSince === null) return false
      return now - s.idleSince >= grace
    })
    .map((s) => s.id)
}

/**
 * What the host has to say about a module that is not answering because of
 * something the host itself did.
 *
 * `discover.ts` establishes the three conditions and writes the sentence for
 * each, and its `silent` sentence is careful and correct: it names the address,
 * says the host expected a module there, and says the program is not running
 * rather than not found. It is still the wrong sentence for a module THIS HOST
 * stopped, because it describes a state of affairs the reader is invited to fix
 * — and there is nothing here to fix.
 *
 * Asleep and silent must not read alike. Silent is "it is not running and I do
 * not know why". Asleep is "I stopped it, on purpose, for a reason, and it
 * comes back on its own". A person who cannot tell those apart goes looking for
 * a fault that does not exist, and this workspace's whole style is that two
 * different facts get two different sentences.
 *
 * Neither is a fourth condition. The vocabulary stays at three words — see the
 * essay in `Conditions.tsx` — and this is a fact about what the host did,
 * carried beside the condition rather than inside it, the same way
 * `ModuleCover` is a state of the page rather than a state of the program.
 */
export type Lifecycle = 'starting' | 'installing' | 'updating' | 'restarting' | 'asleep'

/** The words that mean the host is doing something that ends on its own. */
export function inFlight(lifecycle: Lifecycle | undefined): boolean {
  return lifecycle !== undefined && lifecycle !== 'asleep'
}

/**
 * How long a module may be described as installing before the host stops
 * claiming so. A first `bun install` and the pre-bundle after it take a minute
 * or two; ten is past any of them, and a process still silent then is hung.
 */
export const INSTALLING_FOR_MS = 10 * 60_000

/**
 * A process this host started that lived less than this is one that failed to
 * start, not one that ran and died — it is reported, not started again.
 */
export const MIN_RUN_MS = 10_000

/** Everything `lifecycleOf` may know about what the host is doing to one module. */
export interface Doing {
  /** An update or a restart the host is running for it right now. */
  work: 'updating' | 'restarting' | null
  /** When the host last ran its script, while that is still news. */
  ranAt: number | null
  /** The process the host started is still running. */
  alive: boolean
  /** That process's output says it is installing its dependencies. */
  installing: boolean
  /** The host stopped it because nothing needed it. */
  asleep: boolean
  /**
   * The host is putting a waiting release in place while the module is stopped
   * (`applyWaiting` in `server.ts`), and starts it after if it is wanted. Part
   * of starting: a page told nothing here would draw a Start button over a
   * start already under way. A start itself never waits for a release check.
   */
  levelling: boolean
}

/**
 * The one place that decides which word the host puts beside a module.
 *
 * `silent` is whether nothing answered at its address. An update or a restart
 * the host is running wins over that, because the host is about to take the
 * page away whatever it answers this second. Everything else is said only of a
 * module that is not answering: one that is up needs no explanation.
 */
export function lifecycleOf(silent: boolean, doing: Doing, now: number): Lifecycle | undefined {
  if (doing.work) return doing.work
  if (!silent) return undefined
  if (doing.levelling) return 'starting'
  if (doing.ranAt !== null) {
    const since = now - doing.ranAt
    if (doing.alive && doing.installing && since < INSTALLING_FOR_MS) return 'installing'
    if (since < STARTING_FOR_MS) return 'starting'
  }
  return doing.asleep ? 'asleep' : undefined
}

/**
 * How long the host leaves a module alone after it stops answering, when the
 * host did not start it.
 *
 * Somebody else was running it, and the commonest reason for it to go is that
 * they are restarting it: Ctrl-C, up-arrow, enter. The host now hears it go
 * within a few milliseconds (`tether.ts`), and a host that started its own
 * copy that instant would race theirs for the port — measured: both came up,
 * one moved itself to the next port and rewrote the registration to it, and
 * the canvas framed the wrong one. So for this long the container says the
 * module stopped answering and who is expected to bring it back, the host asks
 * once a second whether it has, and only after that does the ordinary rule
 * apply and the host start it.
 *
 * A dev server takes one to six seconds to come back, so eight covers a
 * restart by hand; a module that died for good is started eight seconds after
 * it went, where the watch alone used to notice inside thirty. A press on
 * Start is never held: that is the person saying so.
 */
export const THEIRS_TO_RESTART_MS = 8_000

/**
 * How often, and for how long, the host goes on asking for a module somebody else was running once
 * `THEIRS_TO_RESTART_MS` has passed and it could not start the module itself. Left to the watch, a
 * module that came back was said to be away for up to `WATCH_EVERY_MS` more (measured: 29.6 s). A
 * refused connection on this computer costs next to nothing, and it ends: after five minutes nobody
 * is in the middle of a restart, and the watch asks as before.
 */
export const AWAY_ASK_EVERY_MS = 3_000
export const AWAY_ASKED_FOR_MS = 5 * 60_000

/** Said on a container whose module somebody else was running, for `THEIRS_TO_RESTART_MS` after it went. */
export function theirsLine(name: string, at: string): string {
  return (
    `${name} stopped answering at ${at} a moment ago. Kehikot did not start it, so it gives whoever did `
    + `${Math.round(THEIRS_TO_RESTART_MS / 1000)} seconds to bring it back before starting it itself — or press Start now.`
  )
}

/** Said on a container whose module the host has just run. */
export function startingLine(name: string, at: string): string {
  return (
    `${name} is starting and has not answered at ${at} yet. ` +
    `This clears up by itself: the module appears here, or this says it started and did not answer.`
  )
}

/** Said while a module the host ran is installing its dependencies. */
export function installingLine(name: string): string {
  return `${name} is installing what it needs before it starts. The first time takes a minute.`
}

/** Said from the moment an update decides the module must be restarted, until it is. */
export function updatingLine(name: string): string {
  return `${name} is being updated. Kehikot stopped it to move it to the new version, and starts it again when that is in place.`
}

/** Said while the host is stopping a running module and starting it again. */
export function restartingLine(name: string): string {
  return `${name} is restarting. The module appears here again when it answers.`
}

/** `line` with a leading module id said as the module's name. Anything else is left as it is. */
export function namedLine(line: string, id: string, name: string): string {
  return line.startsWith(`${id} `) ? `${name}${line.slice(id.length)}` : line
}

/** The line for one in-flight word. `name` is the module's name as a person reads it, never its id. */
export function lifecycleLine(lifecycle: Lifecycle, name: string, at: string): string {
  switch (lifecycle) {
    case 'starting':
      return startingLine(name, at)
    case 'installing':
      return installingLine(name)
    case 'updating':
      return updatingLine(name)
    case 'restarting':
      return restartingLine(name)
    case 'asleep':
      return asleepLine(name, at)
  }
}

/**
 * Said on a container whose module the host ran and which stopped again.
 * `code` is the script's exit code, or null when a signal ended it.
 */
export function exitedLine(name: string, at: string, code: number | null, log: string): string {
  return (
    `${name} was started and stopped again${code === null ? '' : ` (exit code ${code})`} without answering at ${at}. ` +
    `The last of what it printed is below; all of it is in ${log}.`
  )
}

/** Said when the process is still running and has still not answered. */
export function unansweringLine(name: string, at: string, log: string): string {
  return (
    `${name} was started and is still running, but has not answered at ${at}. ` +
    `The last of what it printed is below; all of it is in ${log}. Starting it again stops it first.`
  )
}

/** What this host itself knows about a silent module with nothing in flight. */
export interface Known {
  /** A start by this host that stopped again without answering, and what it printed. */
  failed: { line: string; detail: string[] } | null
  /** Somebody else was running it and it has only just gone. See `THEIRS_TO_RESTART_MS`. */
  theirs: boolean
  /** A process this host started for it is still running, and has not answered since (one that answered and is slow now is busy: `slowSaid`). */
  held: boolean
  log: string
  /** The last of what that process printed. Asked only when it is shown. */
  printed(): string[]
}

/**
 * What the host says INSTEAD of `discover.ts`'s sentence about a silent module
 * with nothing in flight, or null to leave that sentence as it is.
 *
 * The host knows why a program is NOT answering — it ran it, it stopped it,
 * somebody else just did. It knows nothing better about one that answered.
 */
export function silentSaid(
  presence: { id: string; at: string; reached: boolean; served?: true; name?: string },
  known: Known,
): { line: string; detail?: string[] } | null {
  /* A document came back, and `discover.ts` says what is wrong with it. That
     is what is true now, whoever started the program: "has not answered" above
     a log saying "ready" is the host contradicting its own evidence, and the
     log is not the evidence for a manifest it refused. */
  if (presence.served) return null
  /* Not running, and the host knows more than that: it ran it, and it
     stopped again or never answered. The last it printed goes with it. */
  if (known.failed) return { line: known.failed.line, detail: known.failed.detail }
  /* Every sentence names the module as a person reads it: `name`, which
     `server.ts` fills, and the id only when nothing better is known. */
  /* Somebody else's, only just gone, and not reached: who is expected to
     bring it back, and when the host will. */
  if (known.theirs && !presence.reached) return { line: theirsLine(presence.name ?? presence.id, presence.at) }
  if (known.held) return { line: unansweringLine(presence.name ?? presence.id, presence.at, known.log), detail: known.printed() }
  return null
}

/** Said on a container whose module the host stopped because nothing used it. */
export function asleepLine(name: string, at: string): string {
  return (
    `${name} is asleep: no open kehikko or project used it for ${Math.round(GRACE_MS / 60_000)} minutes, ` +
    `so Kehikot stopped it to save memory. Nothing is wrong with it: open a kehikko it is on, or use its tools from an agent, ` +
    `and it starts again at ${at}.`
  )
}

/**
 * How many times the host starts a module again on its own after its process ENDED, within
 * `EXIT_RESTARTS_WINDOW_MS`, before it stops and says so.
 *
 * The one thing the host restarts a module for is its process ending (`ended` in `server.ts`):
 * never a page that is slow to greet, never a quiet frame. A process that lived past `MIN_RUN_MS`
 * and ended was started again at once, every time — so a module that runs for a quarter of a
 * minute and dies would be started forever, on a new port each time with any-port starts, and
 * every page framing it would be handed a new address it could not keep up with. Now each start
 * after an end waits longer (`EXIT_BACKOFF_MS`), and after `EXIT_RESTARTS_MAX` in the window the
 * container says what happened and offers Start. A person's press starts the count again.
 */
export const EXIT_RESTARTS_MAX = 3
export const EXIT_RESTARTS_WINDOW_MS = 10 * 60_000
/** The wait before each start after an end: the first at once, then longer. */
export const EXIT_BACKOFF_MS: readonly number[] = [0, 5_000, 30_000]

/** Said on a container whose module ended too often to be started again on its own. */
export function endedTooOftenLine(name: string, times: number, log: string): string {
  return (
    `${name} stopped ${times} times in ${Math.round(EXIT_RESTARTS_WINDOW_MS / 60_000)} minutes, so Kehikot stopped starting it again on its own. `
    + `The last of what it printed is below; all of it is in ${log}. Press Start to try again.`
  )
}

export class ExitRestarts {
  #ends = new Map<string, number[]>()

  constructor(
    private readonly now: () => number = Date.now,
    private readonly max = EXIT_RESTARTS_MAX,
    private readonly window = EXIT_RESTARTS_WINDOW_MS,
    private readonly backoff: readonly number[] = EXIT_BACKOFF_MS,
  ) {}

  /**
   * Its process ended after running: how long to wait before starting it again, or null for
   * "not again on its own". `times` is how many ends are in the window, this one included.
   */
  ended(id: string): { wait: number; times: number } | { wait: null; times: number } {
    const now = this.now()
    const ends = (this.#ends.get(id) ?? []).filter((at) => now - at < this.window)
    ends.push(now)
    this.#ends.set(id, ends)
    if (ends.length > this.max) return { wait: null, times: ends.length }
    return { wait: this.backoff[Math.min(ends.length - 1, this.backoff.length - 1)] ?? 0, times: ends.length }
  }

  /** How many times its process ended within the window, without counting one: for saying, never for deciding. */
  recent(id: string): number {
    const now = this.now()
    return (this.#ends.get(id) ?? []).filter((at) => now - at < this.window).length
  }

  /** A person pressed Start or Restart: their press, and the count begins again. */
  forget(id: string): void {
    this.#ends.delete(id)
  }
}

/**
 * What a request at a module's MCP door does when nothing answers there and nothing is bringing the
 * module up (`wake` in `moduleProxy.ts`, "Woken by its door"):
 *
 *  - `refuse`: the person stopped it (Stop in the modules menu). It stays stopped; the request is
 *    told so in words (`personStoppedDoorLine`).
 *  - `start`: it is registered and startable: started now, the same start as opening a kehikko it is
 *    on, and the request is held until it answers. Whoever stopped it — this host for being idle,
 *    or the host before it on its way out (every app update) — an agent using its tools wants it.
 *    It used to take this host's own idle stop, which a fresh host has none of (`sleeping` is
 *    memory), so after an update an agent reconnecting was refused, gave the door up, and had no
 *    tools until something else started the module.
 *  - `none`: not startable, or the host's start failed (`failures`): refused as before, so a broken
 *    module is not started again by every call.
 */
export function doorWake(facts: { personStopped: boolean; failed: boolean; registered: boolean; startable: boolean }): 'start' | 'refuse' | 'none' {
  if (facts.personStopped) return 'refuse'
  if (!facts.failed && facts.registered && facts.startable) return 'start'
  return 'none'
}

/** Said to an agent at the MCP door of a module the person stopped. */
export function personStoppedDoorLine(name: string): string {
  return `${name} was stopped by the person in Kehikot, so its tools are not available and Kehikot did not start it. To use it, the person presses Start on it in the Kehikko modules menu.`
}

/** Said to an agent at the MCP door of a module whose start failed: what failed, and that it is not started by every call. */
export function failedDoorLine(name: string, failure: string): string {
  return `${name} is not running: ${failure} Kehikot does not start it again on every call; the person presses Start or Restart on it in the Kehikko modules menu.`
}
