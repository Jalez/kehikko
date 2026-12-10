import type { ConnectionsSetting } from '../shared/connections.ts'
import { z } from 'zod'
import { EPIC_SLUG, LIMITS, contentSignalSchema, isWebAddress, type ContentChange, type FooterItem, type HeaderItem, type SharedAddress, type SharedLocation } from 'kehikot-module-protocol'
import { projectSchema, type Project } from '../shared/projects.ts'
import { subjectsSchema, type Subjects } from '../shared/subject.ts'
import { foldNoteIn, type FoldNote } from './folds.ts'
import { arrangeNoteIn, type ArrangeNote } from '../shared/arrange.ts'
import { announceUpdatesChanged } from './updates.ts'
import { announceRestartChanged } from './restartQueue.ts'
import { announceStepsChanged } from './jobSteps.ts'
import { announceMessagesChanged } from './messagesClient.ts'
import { announceSpacesChanged } from './spacesNews.ts'
import { announceReadsChanged } from './readsNews.ts'
import { loadSpaceKehikot } from './spaceKehikotStore.ts'
import { announceAgentRestartsChanged } from './agentReloads.ts'
import { registryIn, type RegistryView } from './registry.ts'
import { REASON_MOST, type FrameFacts } from '../shared/frameReload.ts'
import type { Told } from '../shared/jump.ts'
import { canvasSchema, type Canvas, type Placement } from '../shared/canvases.ts'
import { settingsOrderIn, type SettingsOrder } from '../shared/settingsJump.ts'

/** The page's requests about kehikot, and the host's stream of news it listens to. The shapes and rules are `canvases.ts`. */
/** Which canvas this browser had open. See below for why this one thing is local. */
export const OPEN_KEY = 'kehikot.frame.open.v1'

/**
 * Every kehikko, from every project, and the projects themselves.
 *
 * Both in one call because both are read at exactly the same moment and a
 * header drawn from two answers that arrived separately is a header that flashes
 * a project with no kehikot in it.
 *
 * ALL the kehikot, deliberately. The page shows one project's worth and keeps
 * the rest, because a module's page is loaded once and kept while it is on the
 * open kehikko or one of the last few left, whichever project they are in —
 * see `framesKept` and `Frames.tsx`. Filtering here would unmount every frame
 * not on the new project at each project switch, which is the reload the user
 * chose re-pointing over.
 */
export async function fetchCanvases(
  signal?: AbortSignal,
  /**
   * Which kehikko this browser remembers having open, for the server's one-time
   * move of the epic off the kehikot and onto the project — see `hintSubject`
   * in `server/projects/canvases.ts`. Only this page knows it; after the first load the
   * server ignores it.
   */
  remembered: number | null = null,
): Promise<{ canvases: Canvas[]; projects: Project[]; trouble: string[]; subjects: Subjects }> {
  const where = remembered === null ? '' : `?open=${remembered}`
  const response = await fetch(`/host/canvases${where}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(`Kehikot answered with error ${response.status}`)
  const body = await response.json()
  return z
    .object({
      canvases: z.array(canvasSchema),
      projects: z.array(projectSchema).default([]),
      /* Sentences about a project's `kehikot.json` that would not read — see
         `server/projects/kehikot.ts`. Defaulted, so an older server still answers. */
      trouble: z.array(z.string()).default([]),
      /* What each project is about. Defaulted, so an older server — whose
         epics were on its kehikot — still answers, with every project about
         nothing until somebody picks. */
      subjects: subjectsSchema,
    })
    .parse(body)
}

export async function createCanvas(name?: string, project?: number | null, placements?: Placement[]): Promise<Canvas> {
  const response = await fetch('/host/canvases', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    /* `placements`: made from a suggested layout (`src/shared/layouts.ts`). */
    body: JSON.stringify({ name, project, ...(placements ? { placements } : {}) }),
  })
  if (!response.ok) throw new Error(`Kehikot answered with error ${response.status}`)
  return z.object({ canvas: canvasSchema }).parse(await response.json()).canvas
}

export interface CanvasEdit {
  name?: string
  project?: number | null
  placements?: Placement[]
}

export async function editCanvas(id: number, edit: CanvasEdit): Promise<Canvas> {
  const response = await fetch(`/host/canvases/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(edit),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ canvas: canvasSchema }).parse(await response.json()).canvas
}

/**
 * The person's switches of how the open kehikko's modules affect each other: the whole setting, to
 * `POST /host/connections` (`PAGE_ONLY`). Never through `editCanvas`: no program may make this.
 */
export async function saveConnections(id: number, connections: ConnectionsSetting): Promise<Canvas> {
  const response = await fetch('/host/connections', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kehikko: id, connections }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ canvas: canvasSchema }).parse(await response.json()).canvas
}

export async function removeCanvas(id: number): Promise<void> {
  const response = await fetch(`/host/canvases/${id}`, { method: 'DELETE' })
  if (!response.ok) throw new Error(await reason(response))
}

/**
 * Why a request failed, in the server's own words when it gave any.
 *
 * "The only canvas cannot be removed" is a sentence somebody needs to read.
 * `409` is not.
 */
async function reason(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  if (body && typeof body.error === 'string') return body.error
  return `Kehikot answered with error ${response.status}`
}

/**
 * Which page this is, so the server can tell one tab's report from another's.
 *
 * In `sessionStorage`, which is per tab and survives a reload — so a page that
 * reloads REPLACES its own report rather than adding a second one beside it.
 * Minted fresh when there is none, and falling back to a value that lives only
 * in this module when storage refuses, which is the private-browsing case: a
 * report that cannot be replaced across a reload is worse than none only if it
 * disagrees with the new one, and the withdrawal on `pagehide` covers that.
 *
 * It is not a credential and there is nothing behind it. See `/host/open` in
 * `server/server.ts`.
 */
const PAGE_KEY = 'kehikot.frame.page.v1'

let minted: string | null = null

export function pageId(): string {
  if (minted) return minted
  try {
    const had = window.sessionStorage.getItem(PAGE_KEY)
    if (had) {
      minted = had
      return had
    }
    const made = crypto.randomUUID()
    window.sessionStorage.setItem(PAGE_KEY, made)
    minted = made
    return made
  } catch {
    minted = crypto.randomUUID()
    return minted
  }
}

/**
 * Tell the server which kehikko this page has open, or that it has none.
 *
 * The one fact this host keeps in the browser rather than on the server, said
 * OUT LOUD to the server anyway — and the difference matters. It is not stored
 * there: it is held in memory, per page, for as long as the process lives, and
 * it exists so that an agent at the host's MCP door can be told which kehikko
 * somebody is looking at instead of guessing. See `server/page/open.ts`.
 *
 * `null` withdraws, which is what a page sends on its way out.
 *
 * Failures are swallowed. A report that did not land costs an agent a refusal
 * naming the kehikot, which is a sentence it can act on; an exception in an
 * effect would cost the person their canvas.
 *
 * It hands back a promise, which it did not need to while only an agent read
 * the report. Now the host also decides which modules to have running from it —
 * see `server/modules/lifecycle.ts` — and the page's next sweep must be the one that
 * comes AFTER the server knows what is open, or the sweep asks about a kehikko
 * the server has not heard of yet and nothing starts until something else
 * happens to look. The promise resolves whether the report landed or not: a
 * failed report is a sweep that finds nothing new, not a page that stops. It
 * resolves to whether the host started anything on it (true when it did not
 * say), so the sweep after it is made only when it can find something new.
 */
export function reportOpen(kehikko: number | null, { again = false }: { again?: boolean } = {}): Promise<{ started: boolean }> {
  const page = pageId()
  const now = Date.now()
  /* The same report from this page, standing and recent: the one already made is the answer.
     `again` is for a server that may have forgotten it (the stream reopened). */
  if (!again && lastReport && lastReport.page === page && lastReport.kehikko === kehikko && now - lastReport.at < REASSERT_MS) return lastReport.said
  /* Nothing was ever said by this page, so there is nothing to withdraw. */
  if (!again && kehikko === null && (!lastReport || lastReport.page !== page)) return Promise.resolve({ started: false })
  const body = JSON.stringify({ page, kehikko })
  const said = fetch('/host/open', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    keepalive: true,
  })
    .then(async (response) => {
      const answer = (await response.json().catch(() => null)) as { started?: unknown } | null
      /* An answer that does not say is one to look after. */
      return { started: answer?.started !== false }
    })
    .catch(() => {
      /* See above; and said again next time, since it may not have landed. */
      if (lastReport?.said === said) lastReport = null
      return { started: true }
    })
  lastReport = { page, kehikko, at: now, said }
  return said
}

/**
 * Say that the person started (`true`) or ended (`false`) a drag or a resize on `kehikko`, so no
 * agent's `arrange_modules` lands under their hand (`server/page/arranging.ts`). Said with `false` only
 * once what the hand left is stored. A failed word is not retried: the host forgets a "started"
 * by itself after a while.
 */
export function reportArranging(kehikko: number, arranging: boolean): void {
  void fetch('/host/arranging', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ page: pageId(), kehikko, arranging }),
    keepalive: true,
  }).catch(() => {})
}

/**
 * The last report this page made, so one said again on focus, on `pageshow` and by React's
 * StrictMode in development is not sent again. Said anew after `REASSERT_MS`: the server believes
 * a report for half a day (`server/page/open.ts`), and a page open longer than that says it again.
 */
let lastReport: { page: string; kehikko: number | null; at: number; said: Promise<{ started: boolean }> } | null = null

const REASSERT_MS = 10 * 60_000

/** For tests: as if this page had reported nothing. */
export function forgetReports(): void {
  lastReport = null
}

/** What `watchCanvases` calls on each piece of news, and when its stream opens. Only `woke` is required. */
export interface CanvasWatchers {
  /**
   * A kehikko changed under this page. With a note when what changed is a
   * fold somebody other than the person made — see `folds.ts`.
   */
  woke: (kehikko: number, folded: FoldNote | null, arranged?: ArrangeNote | null) => void,
  /**
   * What is registered or answering changed: look again — or, with the reading the host sent
   * with the news (`{ registry: true, modules }`), take that instead of asking for it.
   */
  looked?: (reading?: RegistryView) => void,
  /**
   * A project's epics are not what this page last read — see `epicsChanged`
   * in `server/page/wake.ts`. Given the project's id, so a page standing in a
   * different one can leave its dropdown alone.
   */
  wrote?: (project: number) => void,
  /**
   * A project's dispositions changed — see `dispositionsChanged` in
   * `server/page/wake.ts`. Given the project's id for `wrote`'s reason.
   */
  marked?: (project: number) => void,
  /**
   * A project's tracker reading started or landed a read — see
   * `trackerChanged` in `server/page/wake.ts`. The signal comes with the news.
   */
  read?: (project: number, signal: { at: string | null; refreshing: boolean }) => void,
  /**
   * Material kept for a project's epics changed — see `contentChanged` in
   * `server/page/wake.ts`. The list comes with the news, held to the protocol's
   * shape: a list this page cannot read is news that does not happen.
   */
  rewritten?: (project: number, changes: ContentChange[]) => void,
  /**
   * An agent asked the host's door to press one item of a module's header,
   * and the server picked THIS page to do it — see `press` in
   * `server/page/wake.ts`. The one piece of news that is an order rather than a
   * reason to re-read; the page answers it with `answerPress`.
   */
  ordered?: (order: PressOrder) => void,
  /**
   * The stream is open: the first time, and again after every reconnection.
   * A server that restarted has forgotten what this page told it — which
   * headers its modules declared, and which kehikko this page has open — and
   * this is when to say it again. `again` is false the first time.
   */
  opened?: (again: boolean) => void,
  /**
   * A project's inbox changed — see `inboxChanged` in `server/page/wake.ts`.
   * Given the project's id and the revision of the record the news is
   * about; the page re-reads `/host/inbox` unless it already holds that.
   */
  inboxed?: (project: number, rev: number | null) => void,
  /**
   * The list of projects changed — a project was found again where its folder
   * went. See `projectsChanged` in `server/page/wake.ts`. Carries nothing.
   */
  relisted?: () => void,
  /**
   * An agent asked the host's door to show a web address on a kehikko, and the
   * server picked THIS page to do it — see `address` in `server/page/wake.ts`. An
   * order like `ordered`, answered with `answerPress`.
   */
  addressed?: (order: AddressOrder) => void,
  /**
   * An agent asked the host's door to jump the view (`jump`), and the server
   * picked THIS page, the one on screen — see `jump` in `server/page/wake.ts`.
   * Answered with `answerPress`, with who was told of a step.
   */
  jumped?: (order: JumpOrder) => void,
  /**
   * An agent asked to reload one module's page (`reload_container`), and the server picked THIS page,
   * which has its frame — see `frame` in `server/page/wake.ts`. Answered with `answerPress`.
   */
  framed?: (order: FrameOrder) => void,
}

/**
 * Listen for news that something changed under this page, and re-read when it
 * does.
 *
 * The other half of `server/page/wake.ts`. What arrives is an id, or the bare word
 * `registry`, and nothing else — so the caller re-reads the ordinary way. This
 * stream is deliberately not a second route by which a canvas or a condition
 * can arrive, because a second route is a second shape to keep in step.
 *
 * ## The two callbacks, and why the second one is here rather than a timer
 *
 * `woke` is a kehikko somebody else changed. `looked` is the host saying that
 * what is registered — or what is ANSWERING — is not what this page was last
 * told, and the occasion for it is the one every other mechanism in this page
 * misses: a module's server dying while the person sits perfectly still,
 * watching a green light that has stopped being true. Focus does not fire,
 * `visibilitychange` does not fire, nothing is `starting`, and before this the
 * page had no reason to ask again.
 *
 * It is not a poll and it does not become one. The page opens no timer, makes
 * no extra request, and hears nothing at all unless the host actually found
 * something out — see `WATCH_EVERY_MS` in `server/modules/lifecycle.ts` for who does
 * the finding out and what it costs. What this end contributes is one line: it
 * sweeps, exactly as it would have on focus.
 *
 * `EventSource` reconnects on its own when the server restarts, which is worth
 * having: a person editing this host restarts its server constantly, and a page
 * that stopped hearing about changes at the first restart would be a mechanism
 * that works only until it is first tested.
 */
export function watchCanvases(kehikko: number | null, on: CanvasWatchers): () => void {
  const { looked, opened } = on
  /*
   * Which page this is and what it has open, on the URL of the stream itself.
   *
   * The report `reportOpen` makes above is the page SAYING what it has open,
   * and it has one hole: a page that dies without running `pagehide` — a
   * crashed tab, a force-quit browser — never withdraws, and the server has to
   * keep believing it for half a day rather than poll. That hole is what stops
   * the host reclaiming any memory at all after a browser is killed.
   *
   * This stream closes when the browser does, with no heartbeat and no request
   * per tick: it is a connection the page already holds for another reason, and
   * its lifetime is exactly the lifetime of the screen. So the server treats
   * this URL as a report and the socket closing as its withdrawal.
   *
   * The kehikko has to be ON the url rather than reported once, because
   * `EventSource` reconnects on its own — after a server restart, after a
   * sleep — and a reconnection that did not say what it had open would withdraw
   * the report and never restore it. Carrying it means every reconnect
   * re-asserts, which is why this hook is re-run when the open kehikko changes.
   */
  const where = new URL('/host/watch', window.location.origin)
  where.searchParams.set('page', pageId())
  if (kehikko !== null) where.searchParams.set('kehikko', String(kehikko))
  /* A stream that had to reconnect may have missed a wake while it was away —
     the host restarted, the machine slept. Looking again on every reopening
     after the first is what catches up. */
  let before = false
  let stopped = false
  let stream: EventSource
  let again: ReturnType<typeof setTimeout> | null = null
  let wait = REOPEN_FIRST_MS
  const connect = () => {
    again = null
    stream = new EventSource(where.pathname + where.search)
    stream.onopen = () => {
      wait = REOPEN_FIRST_MS
      const reopened = before
      if (reopened) looked?.()
      before = true
      opened?.(reopened)
    }
    /*
     * `EventSource` reconnects on its own only after a connection that DROPPED.
     * A reconnection the server answers with anything but a stream — the dev
     * proxy's 500 while the API is still starting — closes it for good, and a
     * page left with a closed stream never says what it has open again. So a
     * closed stream is opened again here, a little later each time up to
     * `REOPEN_MOST_MS`. This runs only while the host is away; a page whose
     * stream is open makes no requests at all.
     */
    stream.onerror = () => {
      if (stopped || stream.readyState !== CLOSED) return
      again = setTimeout(connect, wait)
      wait = Math.min(wait * 2, REOPEN_MOST_MS)
    }
    stream.onmessage = heard
  }
  const heard = (event: MessageEvent<string>) => {
    try {
      heardWake(JSON.parse(event.data), on)
    } catch {
      /* Not something this page understands. A malformed wake is a wake that
         does not happen, and the page is no worse off than before this existed. */
    }
  }
  connect()
  return () => {
    stopped = true
    if (again !== null) clearTimeout(again)
    stream.close()
  }
}

/** One message of `/host/watch`, as parsed; every field is read as unknown and checked. */
type Wake = Record<string, unknown> | null | undefined

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value)

/**
 * One message of `/host/watch`, told to whichever of `on` it is news for. A field this page does not
 * understand is not news: each is checked for exactly what it should be, and anything else is left.
 */
export function heardWake(parsed: unknown, on: CanvasWatchers): void {
  const wake = parsed as Wake
  const id = wake?.kehikko
  if (whole(id)) on.woke(id, foldNoteIn(wake!.folded), arrangeNoteIn(wake!.arranged))
  heardSignals(wake, on)
  heardCounts(wake, on)
  heardTracker(wake, on)
  heardOrders(wake, on)
}

/** The flags that say only that something is to be read again. */
function heardSignals(wake: Wake, { looked, relisted }: CanvasWatchers): void {
  /* Checked for `=== true` rather than for truthiness, so that a future
     server sending something else under this name is news this page does
     not understand rather than news it half-understands. */
  /* With the reading itself when the host had it in hand (its wait for a module it started
     ended): taken as a look's answer, so no page asks for it again. Without one, look. */
  if (wake?.registry === true) {
    const carried = wake.modules
    looked?.(carried === undefined ? undefined : (registryIn(carried) ?? undefined))
  }
  if (wake?.projects === true) relisted?.()
  /* An automatic module update began, ended or now waits (`server/modules/autoUpdates.ts`): the Updates
     menu and What's new read again, each on its own (`onUpdatesChanged`). */
  if (wake?.updates === true) announceUpdatesChanged()
  /* An app restart held behind queued work moved (protocol 2.110.0): the Updates menu reads it again. */
  if (wake?.restart === true) announceRestartChanged()
  /* An install or update began, changed step or ended (`server/base/jobSteps.ts`): the steps are read again. */
  if (wake?.steps === true) announceStepsChanged()
  /* The host gave a space its kehikko (a space made with one): each space's kehikko is read again. Only then,
     never on every change of a project's spaces, where a read could land over the person's swap. */
  if (wake?.spaceKehikot === true) void loadSpaceKehikot()
  /* An agent restarted a module, or the person took a mark off: the containers' marks are read again. */
  if ((wake as { agentRestarts?: unknown } | null | undefined)?.agentRestarts === true) announceAgentRestartsChanged()
}

/** The news that names a project: its epics, its inbox (with its revision) and what is read alongside it, its messages, its dispositions. */
function heardCounts(wake: Wake, { wrote, inboxed, marked }: CanvasWatchers): void {
  const project = wake?.epics
  if (whole(project)) wrote?.(project)
  const inbox = wake?.inbox
  if (whole(inbox)) {
    const rev = wake!.rev
    inboxed?.(inbox, whole(rev) ? rev : null)
  }
  /* What one of the page's reads alongside an inbox is read from moved (#548): that read is made again (`readsNews.ts`). */
  const reads = wake as { reads?: unknown; read?: unknown } | null | undefined
  if (whole(reads?.reads) && (reads.read === 'afters' || reads.read === 'drafts' || reads.read === 'parents')) announceReadsChanged(reads.reads, reads.read)
  /* Messages between agent sessions changed (protocol 2.41.0): the view reads again. */
  const messaged = wake?.messages
  if (whole(messaged)) announceMessagesChanged(messaged)
  /* A project's spaces changed (protocol 2.121.0): a link, or a parent space. Their readers read again (`spacesNews.ts`). */
  const mapped = (wake as { map?: unknown } | null | undefined)?.map
  if (whole(mapped)) announceSpacesChanged(mapped)
  const disposed = wake?.dispositions
  if (whole(disposed)) marked?.(disposed)
}

/** A tracker reading moved, and a module's content changed. */
function heardTracker(wake: Wake, { read, rewritten }: CanvasWatchers): void {
  const tracked = wake as { tracker?: unknown; at?: unknown; refreshing?: unknown } | null | undefined
  if (whole(tracked?.tracker) && (tracked.at === null || typeof tracked.at === 'string') && typeof tracked.refreshing === 'boolean') {
    read?.(tracked.tracker, { at: tracked.at, refreshing: tracked.refreshing })
  }
  const changed = wake as { content?: unknown; changes?: unknown } | null | undefined
  if (whole(changed?.content)) {
    const changes = contentSignalSchema.safeParse(changed.changes)
    if (changes.success) rewritten?.(changed.content, changes.data)
  }
}

/** An order to this page: a press, an address to show, a jump, a module's frame. */
function heardOrders(wake: Wake, { ordered, addressed, jumped, framed }: CanvasWatchers): void {
  const order = pressOrderIn(wake?.press)
  if (order) ordered?.(order)
  const asked = addressOrderIn(wake?.address)
  if (asked) addressed?.(asked)
  const jump = jumpOrderIn(wake?.jump)
  if (jump) jumped?.(jump)
  const frame = frameOrderIn(wake?.frame)
  if (frame) framed?.(frame)
}

/** `EventSource.CLOSED`, spelled out so this file does not need the global to read it. */
const CLOSED = 2

/** How soon a stream the host closed for good is opened again, the first time. */
export const REOPEN_FIRST_MS = 500

/** And at most — so a page notices a host that is back within a couple of seconds. */
export const REOPEN_MOST_MS = 2000

/**
 * One press an agent asked for, as the server hands it to the page that is to
 * make it: which module on which kehikko, which item, and the option or the
 * state wanted. `id` is the server's, and comes back with the answer.
 */
export interface PressOrder {
  id: string
  kehikko: number
  module: string
  item: string
  value?: string | boolean
  /** Protocol 2.38.0: `footer` for an item of the module's footer; absent for one of its header. */
  place?: 'footer'
  /** Protocol 2.46.0: the text to submit in a footer field. */
  text?: string
}

/**
 * A press order off the stream, or `null` for anything that is not one — and
 * for one addressed to another page. The server sends an order only down the
 * streams of the page it chose; the check here is the page not taking that on
 * trust.
 */
export function pressOrderIn(value: unknown, page: string = pageId()): PressOrder | null {
  if (typeof value !== 'object' || value === null) return null
  const said = value as Record<string, unknown>
  const short = (one: unknown): one is string => typeof one === 'string' && one.length > 0 && one.length <= 64
  if (said.page !== page) return null
  if (!short(said.id) || !short(said.module) || !short(said.item)) return null
  if (typeof said.kehikko !== 'number' || !Number.isInteger(said.kehikko) || said.kehikko <= 0) return null
  if (said.value !== undefined && typeof said.value !== 'boolean' && !short(said.value)) return null
  if (said.text !== undefined && (typeof said.text !== 'string' || said.text.length > LIMITS.FOOTER_INPUT)) return null
  return {
    id: said.id,
    kehikko: said.kehikko,
    module: said.module,
    item: said.item,
    ...(said.value === undefined ? {} : { value: said.value }),
    ...(said.place === 'footer' ? { place: 'footer' as const } : {}),
    ...(said.place === 'footer' && typeof said.text === 'string' ? { text: said.text } : {}),
  }
}

/**
 * A web address an agent asked to have shown on a kehikko (protocol 2.16.0),
 * as the server hands it to the page that is to show it. `id` comes back with
 * the answer, through `answerPress`.
 */
export interface AddressOrder {
  id: string
  kehikko: number
  url: string
  title?: string
}

/**
 * An address order off the stream, or `null` for anything that is not one —
 * for one addressed to another page, and for an address the protocol would not
 * take. Checked here again rather than taken on the server's word.
 */
export function addressOrderIn(value: unknown, page: string = pageId()): AddressOrder | null {
  if (typeof value !== 'object' || value === null) return null
  const said = value as Record<string, unknown>
  if (said.page !== page) return null
  if (typeof said.id !== 'string' || !said.id || said.id.length > 64) return null
  if (typeof said.kehikko !== 'number' || !Number.isInteger(said.kehikko) || said.kehikko <= 0) return null
  if (!isWebAddress(said.url)) return null
  if (said.title !== undefined && (typeof said.title !== 'string' || !said.title.trim() || said.title.length > LIMITS.TITLE)) return null
  return { id: said.id, kehikko: said.kehikko, url: said.url, ...(said.title === undefined ? {} : { title: said.title.trim() }) }
}

/**
 * Where an agent asked to jump the view, as the server hands it to the page on
 * screen. Anything absent is "stay where you are". `id` comes back with the
 * answer, through `answerPress`.
 */
export interface JumpOrder extends Partial<SettingsOrder> {
  id: string
  project?: number
  kehikko?: string
  epic?: string
  parts?: string[]
  /** The space by its path of ids, when it is deeper than epic and parts say (protocol 2.89.0); its first id is `epic`. */
  space?: string[]
  step?: number
  title?: string
}

/** A jump order off the stream, or `null` for anything that is not one — and for one addressed to another page. */
export function jumpOrderIn(value: unknown, page: string = pageId()): JumpOrder | null {
  if (typeof value !== 'object' || value === null) return null
  const said = value as Record<string, unknown>
  if (said.page !== page) return null
  if (typeof said.id !== 'string' || !said.id || said.id.length > 64) return null
  if (said.project !== undefined && (typeof said.project !== 'number' || !Number.isInteger(said.project) || said.project <= 0)) return null
  if (said.kehikko !== undefined && (typeof said.kehikko !== 'string' || !said.kehikko || said.kehikko.length > 64)) return null
  if (said.epic !== undefined && (typeof said.epic !== 'string' || !EPIC_SLUG.test(said.epic))) return null
  if (said.parts !== undefined && (!Array.isArray(said.parts) || said.parts.length > 64 || !said.parts.every((one) => typeof one === 'string' && one.length > 0 && one.length <= 64))) return null
  if (said.space !== undefined && (!Array.isArray(said.space) || said.space.length > 32 || said.space[0] !== said.epic || !said.space.every((one) => typeof one === 'string' && EPIC_SLUG.test(one)))) return null
  if (said.step !== undefined && (typeof said.step !== 'number' || !Number.isInteger(said.step) || said.step < 1 || said.step > 999)) return null
  const title = typeof said.title === 'string' && said.title.trim() && said.title.length <= LIMITS.TITLE ? said.title.trim() : undefined
  return {
    id: said.id,
    ...(said.project !== undefined ? { project: said.project as number } : {}),
    ...(said.kehikko !== undefined ? { kehikko: said.kehikko as string } : {}),
    ...(said.epic !== undefined ? { epic: said.epic as string } : {}),
    ...(said.parts !== undefined ? { parts: [...new Set(said.parts as string[])] } : {}),
    ...(said.space !== undefined ? { space: [...(said.space as string[])] } : {}),
    ...(said.step !== undefined ? { step: said.step as number } : {}),
    ...(title ? { title } : {}), ...settingsOrderIn(said.settings),
  }
}

/**
 * Tell the server what each module on the open kehikko has declared for its
 * header.
 *
 * The declarations live in this page — a module says them to the frame it is
 * in — and the host's MCP door is on the server. This is how the door comes
 * to list a container's items in `read_canvas` and to judge a `press_item`
 * before anything is pressed. The whole map every time, like a declaration
 * itself: it replaces what this page said before. See `server/page/headers.ts`.
 *
 * Failures are swallowed, for `reportOpen`'s reason: a post that did not land
 * costs an agent a refusal it can act on.
 */
export function postHeaders(
  kehikko: number,
  headers: Readonly<Record<string, readonly HeaderItem[]>>,
  /* Where in a change's code somebody is pointing on it (protocol 2.13.0), so
     `read_canvas` can say it. The same posting, because it is the same kind of
     fact: about this page's screen, held per page, gone with the process. */
  location: SharedLocation | null = null,
  /* The last web address handed to it (protocol 2.16.0), for `read_canvas`, for the location's reason. */
  address: SharedAddress | null = null,
  /* What each container declared for its footer (protocol 2.38.0), for `read_canvas` and `press_item`. */
  footers: Readonly<Record<string, readonly FooterItem[]>> = {},
): Promise<void> {
  return fetch('/host/headers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    /* `at`, so a posting that arrives after a later one does not replace it. */
    body: JSON.stringify({ page: pageId(), kehikko, at: Date.now(), headers, location, address, footers }),
  })
    .then(() => undefined)
    .catch(() => {
      /* See above. */
    })
}

/**
 * A module's frame on a kehikko this page has open, to look at or to give a new document
 * (`reload_container`). `id` comes back with the answer, through `answerPress`.
 */
export interface FrameOrder {
  id: string
  kehikko: number
  module: string
  do: 'look' | 'reload'
  by: string
  reason: string
}

/** A frame order off the stream, or `null` for anything that is not one — and for one addressed to another page. */
export function frameOrderIn(value: unknown, page: string = pageId()): FrameOrder | null {
  if (typeof value !== 'object' || value === null) return null
  const said = value as Record<string, unknown>
  const short = (one: unknown, most = 64): one is string => typeof one === 'string' && one.length > 0 && one.length <= most
  if (said.page !== page) return null
  if (!short(said.id) || !short(said.module) || !short(said.by, 200) || !short(said.reason, REASON_MOST)) return null
  if (typeof said.kehikko !== 'number' || !Number.isInteger(said.kehikko) || said.kehikko <= 0) return null
  if (said.do !== 'look' && said.do !== 'reload') return null
  return { id: said.id, kehikko: said.kehikko, module: said.module, do: said.do, by: said.by, reason: said.reason }
}

/** Tell the server what became of a press it ordered: taken, or not and why; of a frame, what this page knows of it and what came of its reload. */
export function answerPress(
  id: string,
  came: { ok: boolean; why: string; told?: readonly Told[]; ignored?: boolean; frame?: FrameFacts; reloaded?: { ms: number | null } },
): Promise<void> {
  return fetch('/host/pressed', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ page: pageId(), id, ok: came.ok, why: came.why, ...(came.told ? { told: came.told } : {}), ...(came.ignored ? { ignored: true } : {}), ...(came.frame ? { frame: came.frame } : {}), ...(came.reloaded ? { reloaded: came.reloaded } : {}) }),
  })
    .then(() => undefined)
    .catch(() => {
      /* The server gives up on its own deadline and says no page answered. */
    })
}

/**
 * Which canvas was open, remembered per browser rather than per person.
 *
 * The canvases themselves are on the server, and this one fact is not, on
 * purpose: two windows on two screens showing two canvases is a reasonable
 * thing to do, and a server that stored "the current canvas" would make them
 * fight over it. It is also the one piece of this whose loss costs nothing —
 * a forgotten choice means opening on the first canvas, which is where a person
 * starts anyway.
 */
export function readOpen(storage: Pick<Storage, 'getItem'>): number | null {
  try {
    const raw = storage.getItem(OPEN_KEY)
    if (raw === null) return null
    const id = Number(raw)
    return Number.isInteger(id) && id > 0 ? id : null
  } catch {
    return null
  }
}

export function writeOpen(storage: Pick<Storage, 'setItem'>, id: number): void {
  try {
    storage.setItem(OPEN_KEY, String(id))
  } catch {
    /* Private browsing, or storage refused. It opens on the first canvas next
       time, which is a smaller loss than an exception in a click handler. */
  }
}

/**
 * Which canvas to open, given what is stored and what exists.
 *
 * A remembered canvas that has since been deleted — in another window, most
 * likely — falls back to the first rather than to nothing. There is always at
 * least one canvas; the server guarantees it.
 */
export function chooseOpen(
  canvases: readonly Canvas[],
  remembered: number | null,
  /**
   * Which project's kehikot are on offer, or null for "any".
   *
   * A remembered kehikko in ANOTHER project is not the one to open: the header
   * shows one project at a time, and opening a kehikko the dropdown beside it
   * does not list would be a canvas whose own switcher cannot see it. So the
   * memory is honoured only when it belongs here, and otherwise the first
   * kehikko of this project is opened — which is where a person starts anyway.
   */
  project: number | null = null,
): number | null {
  const here = project === null ? canvases : canvases.filter((canvas) => canvas.project === project)
  if (remembered !== null && here.some((canvas) => canvas.id === remembered)) return remembered
  return here[0]?.id ?? null
}
