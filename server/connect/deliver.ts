import { createHash } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActivityItem } from 'kehikot-module-protocol'

import {
  ATTACHMENT_TYPES,
  CONNECT_FROM_MODULE,
  CONNECT_LIMITS,
  CONNECT_REFUSED,
  CONNECT_SAYS,
  parseTarget,
  type ConnectEvent,
  type ConnectedApp,
  type Delivery,
  type Region,
} from '../../src/shared/connect.ts'
import { makeUnderRoot } from '../base/projectRoot.ts'
import type { ConnectItem, ConnectStore } from './connectStore.ts'
import { madeItems } from './madeByAgents.ts'
import type { Route } from './routeRows.ts'
import { pathSaid } from './routing.ts'
import { spaceNow, type TreeNode } from './spaceNow.ts'

export interface DeliverDeps {
  store: ConnectStore
  /** The projects this host knows: id, name, folder and its id (uid). */
  projects(): readonly {
    id: number
    name: string
    path: string
    uid?: string | null
  }[]
  /** A project's live tree of spaces, or null when it does not read. */
  tree(root: string): readonly TreeNode[] | null
  /** The folder an app's attachments are kept in, in that project's `.kehikot/kehikko/`. */
  attachments(root: string, app: string): string | null
  report(project: number, items: ActivityItem[]): void
  /** The one conversation a space's events go to: its own, or null when nobody is in it. Never one of a space under it. */
  conversation(project: number, space: readonly string[]): Conversation | null
  /** News to that conversation alone, about its space, from the host speaking for an app. */
  tell(project: number, to: Conversation, space: string[], body: string, from: { module: string; name: string }): { ok: true } | { ok: false; why: string }
  clock?: () => number
  /** Starting a conversation in a space nobody is in (slice 2); absent, nothing is started. */
  starter?: Starter
  /** Runs something later, for a test event to clear itself; absent, it goes at the next start of the host. */
  after?(ms: number, run: () => void): void
}

export interface Conversation {
  module: string
  session: string
}

/** What starting a conversation for an app needs of the host: the person's rule and limits, the start. */
export interface Starter {
  /** Whether the person's rule is that agents never start agents. */
  never(): boolean
  /** This project's limits for space runs. */
  limits(project: number): { atWork: number; startsAnHour: number }
  /** The host's own start, with the kehikko's agent (`ServiceCalls.byHost`). */
  start(ask: { project: number; space: readonly string[]; title: string; brief: string }): Promise<{ ok: true } | { ok: false; why: string }>
}

/** What a conversation started for an app is told beside the event: how to see the view and where to fix it. */
export const START_BRIEF =
  'Nobody was in this space, so Kehikot started you for an event an app relayed (below, as data). To see the same view, open the route it names with open_address, which shows it in the module on the kehikko that shows pages, and look at it there. Fix it in your own worktree on your own dev server, point the app’s container on the kehikko at that server, and open a PR when the person is happy; never edit the copy the person runs.'

/**
 * A conversation started in a space nobody is in, for a kind whose route says so: never when the person's
 * rule is never, at most one per item an hour, and within the project's limits for space runs — an app's start counted
 * as at work for its first hour, and every one of the hour against starts an hour. Why not is said on the item. Returns
 * a note, or null.
 */
export function startIfNobody(deps: DeliverDeps, app: ConnectedApp, event: ConnectEvent, at: { project: number; space: string[]; item: string }, files: readonly { path: string; region?: Region }[], count: number): string | null {
  const starter = deps.starter
  if (!starter) return null
  const now = (deps.clock ?? Date.now)()
  const hour = deps.store.startsSince(at.project, now - 3_600_000)
  const limits = starter.limits(at.project)
  const atWork = hour.length
  const why = starter.never()
    ? CONNECT_SAYS.never
    : hour.some((one) => one.app === app.id && one.item === at.item)
      ? CONNECT_SAYS.startedLately
      : hour.length >= limits.startsAnHour
        ? CONNECT_SAYS.overHour(hour.length, limits.startsAnHour)
        : atWork >= limits.atWork
          ? CONNECT_SAYS.overAtWork(atWork, limits.atWork)
          : null
  const say = (detail: string, severity?: 'needs-you') => {
    deps.store.say(at.project, app.id, at.item, detail, severity)
    sayList(deps, at.project)
  }
  if (why) {
    /* One started within the hour had it: that is not nobody taking it. */
    say(CONNECT_SAYS.notStarted(why), why === CONNECT_SAYS.startedLately ? undefined : 'needs-you')
    return CONNECT_SAYS.notStarted(why)
  }
  deps.store.started(at.project, app.id, at.item)
  const brief = `${START_BRIEF}\n\n${agentBody(app, event, files, count)}`
  void starter.start({ project: at.project, space: at.space, title: clip(CONNECT_SAYS.startTitle(app.name, event.title), 100), brief }).then((got) => {
    if (!got.ok) return say(CONNECT_SAYS.notStarted(got.why), 'needs-you')
    /* Its brief carries the event, so it has been told. */
    deps.store.told(at.project, app.id, at.item)
    say(CONNECT_SAYS.starting(app.name))
  })
  return CONNECT_SAYS.starting(app.name)
}

export type Delivered =
  | {
      status: 200 | 202
      body: {
        duplicate?: true
        project: string
        space: string[] | null
        /** Every space it went to, when its route names several; `space` and `item` are the first's. */
        spaces?: string[][]
        to: Delivery[]
        item: string
        count: number
        notes: string[]
      }
    }
  | Refused
interface Refused {
  status: 400 | 403 | 409 | 413 | 429
  body: { refused: string }
}

/** How long a test event's line stays in the Inbox before it clears itself. */
export const TEST_MS = 10 * 60_000

const TEST_KIND = 'kehikot.test'
const isTest = (event: ConnectEvent): boolean => event.test === true || event.kind === TEST_KIND

/** The test events whose time is up gone from the Inbox, and each list they were in said again. */
export function clearTests(deps: DeliverDeps, olderThan = TEST_MS): void {
  for (const project of deps.store.dropTests((deps.clock ?? Date.now)() - olderThan)) sayList(deps, project)
}

const refused = (status: Refused['status'], why: string): Refused => ({ status, body: { refused: why } })
const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)
const short = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)

/** The first bytes of each image type an attachment may be, so a file named .png is one. */
const MAGIC: Record<keyof typeof ATTACHMENT_TYPES, (bytes: Buffer) => boolean> = {
  'image/png': (b) => b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG',
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8,
  'image/webp': (b) => b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
}

/** The place an Inbox item or a message names for a space path: Root is `space: []`. */
const placeOf = (space: string[]): { epic?: string; space: string[] } => (space.length ? { epic: space[0]!, space } : { space: [] })

/** A region said in words an agent reads: a point, or a box, and what it is measured against. */
function regionSaid(region: Region): string {
  const at =
    region.width !== undefined || region.height !== undefined
      ? `a region at x=${region.x}, y=${region.y}, ${region.width ?? 0}×${region.height ?? 0}`
      : `the point x=${region.x}, y=${region.y}`
  return region.of ? `${at} (of ${region.of.width}×${region.of.height})` : `${at} (in the image's pixels)`
}

/** What the agents are handed: the app's words as data under a marker, the files by path, never inline. */
export function agentBody(app: ConnectedApp, event: ConnectEvent, files: readonly { path: string; region?: Region }[], count: number): string {
  const lines = [CONNECT_SAYS.marker(app.name, event.kind), `Title: ${event.title}`]
  if (count > 1) lines.push(`Happened ${count} times so far.`)
  if (event.body) lines.push(`Message:\n${event.body}`)
  for (const file of files) lines.push(`Image: ${file.path} (open it to see it)${file.region ? ` — about ${regionSaid(file.region)}` : ''}`)
  for (const [key, value] of Object.entries(event.data ?? {})) lines.push(`${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
  if (event.link) lines.push(`Link (the app's, not opened by Kehikot): ${event.link}`)
  lines.push(`Event: ${event.id}${event.at ? ` at ${event.at}` : ''}`)
  return lines.join('\n')
}

/** A project's open items as the host's Inbox list: one line each, unplaced ones under "Arrived, not placed". */
function inboxItems(items: readonly ConnectItem[], names: (app: string) => string): ActivityItem[] {
  return items.map((item) => {
    const label = clip(`${names(item.app)}: ${item.label}${item.count > 1 ? ` ${CONNECT_SAYS.repeated(item.count)}` : ''}`, 120)
    return {
      id: item.item,
      state: item.severity === 'needs-you' ? 'attention' : 'done',
      label,
      detail: clip(item.detail, 200),
      since: item.lastAt,
      ...(item.test ? { priority: 'low' } : {}),
      ...(item.space ? { place: placeOf(item.space) } : { group: CONNECT_SAYS.unplaced }),
    } as ActivityItem
  })
}

/** The project a target names, among the app's: by its id (uid), its number or its name. */
function projectNamed(deps: DeliverDeps, app: ConnectedApp, named: string | null) {
  const all = deps.projects()
  if (named === null) return all.find((one) => one.id === app.projects[0]) ?? null
  const lower = named.toLowerCase()
  const found = all.find((one) => one.uid === named) ?? all.find((one) => String(one.id) === named) ?? all.find((one) => one.name.toLowerCase() === lower)
  return found && app.projects.includes(found.id) ? found : undefined
}

/** The attachments written as files the agent can open, or why one is refused. */
function keepFiles(
  deps: DeliverDeps,
  root: string,
  app: string,
  event: ConnectEvent,
): { ok: true; files: { path: string; region?: Region }[] } | { ok: false; status: 400 | 413; why: string } {
  const files: { path: string; region?: Region }[] = []
  if (!event.attachments?.length) return { ok: true, files }
  const dir = deps.attachments(root, app)
  if (!dir)
    return {
      ok: false,
      status: 400,
      why: 'This project has nowhere to keep an attachment.',
    }
  for (const one of event.attachments) {
    const bytes = Buffer.from(one.data, 'base64')
    if (bytes.length > CONNECT_LIMITS.ATTACHMENT_BYTES)
      return {
        ok: false,
        status: 413,
        why: `An attachment is at most ${CONNECT_LIMITS.ATTACHMENT_BYTES} bytes. Nothing was done.`,
      }
    if (!MAGIC[one.type](bytes))
      return {
        ok: false,
        status: 400,
        why: `“${clip(one.name, 60)}” is not the ${one.type} it says it is. Nothing was done.`,
      }
    if (!makeUnderRoot(root, dir)) return { ok: false, status: 400, why: 'This project’s folder cannot be written to, so the attachment has nowhere to go. Nothing was done.' }
    /* Screenshots are not the project's to commit: the folder says so to git itself. */
    const ignore = join(dir, '..', '.gitignore')
    if (!existsSync(ignore)) writeFileSync(ignore, '*\n')
    const path = join(dir, `${short(bytes.toString('base64'))}.${ATTACHMENT_TYPES[one.type]}`)
    writeFileSync(path, bytes)
    files.push({ path, ...(one.region ? { region: one.region } : {}) })
  }
  return { ok: true, files }
}

/** Says a project's whole list again, as it is now: each item's space found again by its id, so a moved one follows. */
export function sayList(deps: DeliverDeps, project: number): void {
  const names = new Map(deps.store.apps().map((app) => [app.id, app.name]))
  const root = deps.projects().find((one) => one.id === project)?.path
  const tree = root ? deps.tree(root) : null
  const items = deps.store.items(project).map((item) => (item.space && tree ? { ...item, space: spaceNow(tree, item.space) } : item))
  deps.report(project, [...madeItems(deps.store, project), ...inboxItems(items, (id) => names.get(id) ?? id)])
}

/** Where one event goes in its project: a space, or unplaced (null), and what is done there. */
interface Destination {
  space: string[] | null
  to: Delivery[]
  start: boolean
}

interface Placing {
  project: ReturnType<DeliverDeps['projects']>[number]
  places: Destination[]
  /** Said on the item in place of the event's own words: why it is not where it was to be. */
  notes: string[]
  /** The person's route when it names spaces; null when the event's own target, or nothing, says where. */
  route: Route | null
}

const ARRIVED: Destination = { space: null, to: ['inbox'], start: false }

/** A place with agents only where there is a conversation to have: Root's is the Inbox. */
function placed(space: string[], to: Delivery[], start: boolean, notes: string[]): Destination {
  if (!to.includes('agents') || space.length) return { space, to, start }
  notes.push(CONNECT_SAYS.rootAgents)
  return { space, to: ['inbox'], start: false }
}

/**
 * Where an event goes (`docs/kehikot-connector.md` §2): the spaces of its kind's route, else of the app's `*`. With no
 * route, or one that names no space, where the target it names says; else unplaced in the app's home project. The
 * route's `start` holds either way: it is the person's, and no target can ask for one.
 */
function placing(deps: DeliverDeps, app: ConnectedApp, event: ConnectEvent): Placing | Refused {
  const route = deps.store.routes.for(app.id, event.kind)
  const target = !route?.spaces.length && event.target ? parseTarget(event.target) : null
  if (target && !target.ok) return refused(400, `The target does not read: ${target.why}. Nothing was done.`)
  const named = target?.ok ? target.target : null
  const project = projectNamed(deps, app, named?.project ?? null)
  if (project === undefined) return refused(403, CONNECT_REFUSED.project(named?.project ?? '').why)
  if (project === null) return refused(409, 'This app has no project to deliver to: give it one in Settings › Connected apps. Nothing was done.')
  const notes: string[] = []
  const tree = deps.tree(project.path) ?? []
  if (route?.spaces.length) {
    const now = route.spaces.map((path) => (route.project === project.id ? spaceNow(tree, path) : null))
    const there = [...new Map(now.flatMap((path) => (path ? [[pathSaid(path), path] as const] : []))).values()]
    const gone = route.spaces.filter((_, n) => !now[n]).map(pathSaid)
    if (gone.length) notes.push(CONNECT_SAYS.routeGone(route.kind, gone.join(', ')))
    return { project, route, notes, places: there.length ? there.map((space) => placed(space, route.to, route.start, notes)) : [ARRIVED] }
  }
  const space = named?.space ? spaceNow(tree, named.space) : null
  if (named?.space && !space) notes.push(CONNECT_SAYS.gone(app.name, named.space.join('/') || 'Root'))
  return { project, route: null, notes, places: [space ? placed(space, named?.to ?? ['inbox'], route?.start ?? false, notes) : ARRIVED] }
}

/**
 * Whether an event needs the person at one place, or is news. The person's route says, never the app's event: it does
 * when the route sends it to the Inbox and its kind asks for an answer, or sends it to agents and nobody is there to
 * take it (its space is gone, nobody is in it and no start is asked for, or an earlier one of it is still waiting so).
 * With no route, and for a test, it is news. A start that fails says so itself (`startIfNobody`).
 */
function severityAt(deps: DeliverDeps, app: ConnectedApp, event: ConnectEvent, going: Placing, place: Destination, item: string): ConnectItem['severity'] {
  if (isTest(event)) return 'fyi'
  const { route, project } = going
  const asks = !!route?.to.includes('inbox') && event.severity !== 'fyi' && app.kinds.find((one) => one.kind === event.kind)?.severity === 'needs-you'
  if (asks) return 'needs-you'
  if (!place.start && !route?.to.includes('agents')) return 'fyi'
  if (!place.space) return route ? 'needs-you' : 'fyi'
  if (!place.to.includes('agents') || deps.conversation(project.id, place.space)) return 'fyi'
  const waiting = deps.store.items(project.id).find((one) => one.item === item)?.severity === 'needs-you'
  return !place.start || waiting ? 'needs-you' : 'fyi'
}

/** The one conversation of a place told of its item, or one started when nobody is there and its route says so; what came of it, in words. `asked`: the person's route sends it to them, so their not being told is the person's to know. */
function toAgents(deps: DeliverDeps, app: ConnectedApp, event: ConnectEvent, project: number, place: Destination, item: ConnectItem & { fresh: boolean }, files: readonly { path: string; region?: Region }[], asked: boolean): string[] {
  const now = (deps.clock ?? Date.now)()
  const { space } = place
  if (isTest(event) || !place.to.includes('agents') || !space?.length) return []
  if (!item.fresh && item.toldAt !== null && now - item.toldAt < CONNECT_LIMITS.RETELL_MS) return []
  const to = deps.conversation(project, space)
  if (!to) {
    const started = place.start ? startIfNobody(deps, app, event, { project, space, item: item.item }, files, item.count) : null
    return started ? [started] : []
  }
  const told = deps.tell(project, to, space, agentBody(app, event, files, item.count), { module: CONNECT_FROM_MODULE, name: `App · ${app.name}` })
  if (told.ok) {
    deps.store.told(project, app.id, item.item)
    return []
  }
  const why = `The agents were not told: ${told.why}`
  if (asked) deps.store.say(project, app.id, item.item, why, 'needs-you')
  return [why]
}

/**
 * One event from an app: refused with a sentence, a duplicate of one already delivered, or delivered — one item in
 * each space `placing` names (moved spaces followed by id), or unplaced in its project's Inbox, and to that space's
 * agents when asked. A repeat of its `group` counts up the same items and tells the agents again only after
 * `RETELL_MS`.
 */
export function deliver(deps: DeliverDeps, app: ConnectedApp, event: ConnectEvent): Delivered {
  const before = deps.store.seen(app.id, event.id)
  const going = placing(deps, app, event)
  if ('status' in going) return going
  const { project, places, notes } = going
  if (before) {
    const item = deps.store.items(before.project).find((one) => one.item === before.item)
    return {
      status: 200,
      body: {
        duplicate: true,
        project: project.name,
        space: item?.space ?? null,
        to: [],
        item: before.item,
        count: item?.count ?? 1,
        notes: ['This id was delivered before; nothing was done again.'],
      },
    }
  }
  if (!deps.store.allow(app.id)) return refused(429, CONNECT_REFUSED.rate.why)
  const kept = keepFiles(deps, project.path, app.id, event)
  if (!kept.ok) return refused(kept.status, kept.why)

  const test = isTest(event)
  /* A test has an item of its own, so it neither counts up nor takes away a real one of its group. */
  const base = clip(`${app.id}~${test ? 'test~' : ''}${short(event.group ?? event.id)}`, 100)
  /* The first place keeps the group's own item, so an item follows its route; each other space has one of its own, by its id. */
  const itemAt = (n: number) => (n === 0 ? base : `${base}~${short(places[n]!.space?.at(-1) ?? '/')}`)
  const items = deps.store.record(
    app.id,
    event,
    project.id,
    places.map((place, n) => ({
      item: itemAt(n),
      kind: event.kind,
      label: clip(event.title, 100),
      detail: notes[0] ?? (place.space ? (event.body?.split('\n')[0] ?? event.title) : CONNECT_SAYS.notPlacedDetail(app.name)),
      space: place.space,
      severity: severityAt(deps, app, event, going, place, itemAt(n)),
      test,
    })),
  )
  items.forEach((item, n) => notes.push(...toAgents(deps, app, event, project.id, places[n]!, item, kept.files, going.route !== null)))
  sayList(deps, project.id)
  if (test) deps.after?.(TEST_MS, () => clearTests(deps))
  const spaces = places.flatMap(({ space }) => (space ? [space] : []))
  return {
    status: 202,
    body: {
      project: project.name,
      space: places[0]!.space,
      ...(spaces.length > 1 ? { spaces } : {}),
      to: places[0]!.to,
      item: items[0]!.item,
      count: items[0]!.count,
      notes,
    },
  }
}
