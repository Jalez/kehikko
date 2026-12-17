import { createHash } from 'node:crypto'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ActivityItem, MessagePlace } from 'kehikot-module-protocol'

import {
  ANY_KIND,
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
import { editRoutes, pathSaid } from './routing.ts'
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
  /** News to the agents at a place, from the host speaking for an app. */
  tell(project: number, place: MessagePlace, body: string, from: { module: string; name: string }): { ok: true } | { ok: false; why: string }
  clock?: () => number
  /** Starting a conversation in a space nobody is in (slice 2); absent, nothing is started. */
  starter?: Starter
}

/** What starting a conversation for an app needs of the host: who is live, the person's rule and limits, the start. */
export interface Starter {
  liveIn(project: number, space: readonly string[]): readonly unknown[]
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
  if (!starter || starter.liveIn(at.project, at.space).length) return null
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
  const say = (detail: string) => {
    deps.store.say(at.project, app.id, at.item, detail)
    sayList(deps, at.project)
  }
  if (why) {
    say(CONNECT_SAYS.notStarted(why))
    return CONNECT_SAYS.notStarted(why)
  }
  deps.store.started(at.project, app.id, at.item)
  const brief = `${START_BRIEF}\n\n${agentBody(app, event, files, count)}`
  void starter.start({ project: at.project, space: at.space, title: clip(CONNECT_SAYS.startTitle(app.name, event.title), 100), brief }).then((got) => say(got.ok ? CONNECT_SAYS.starting(app.name) : CONNECT_SAYS.notStarted(got.why)))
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
export function inboxItems(items: readonly ConnectItem[], names: (app: string) => string): ActivityItem[] {
  return items.map((item) => {
    const label = clip(`${names(item.app)}: ${item.label}${item.count > 1 ? ` ${CONNECT_SAYS.repeated(item.count)}` : ''}`, 120)
    return {
      id: item.item,
      state: item.severity === 'needs-you' ? 'attention' : 'done',
      label,
      detail: clip(item.detail, 200),
      since: item.lastAt,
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
  routed: boolean
}

const ARRIVED: Destination = { space: null, to: ['inbox'], start: false }

/** A place with agents only where there is a conversation to have: Root's is the Inbox. */
function placed(space: string[], to: Delivery[], start: boolean, notes: string[]): Destination {
  if (!to.includes('agents') || space.length) return { space, to, start }
  notes.push(CONNECT_SAYS.rootAgents)
  return { space, to: ['inbox'], start: false }
}

/**
 * An app whose start switch was on from before routes: its event for a space's agents starts a conversation as it did,
 * and the switch becomes the app's `*` route, with the space and deliveries its target gave (a target is only ever in
 * the app's events, so not before one comes). A target in another project than its home cannot be a route: it goes on
 * as it was.
 */
function carried(deps: DeliverDeps, app: ConnectedApp, project: number, place: Destination): Destination {
  if (!place.space?.length || !place.to.includes('agents') || !deps.store.oldStart(app.id)) return place
  if (project === app.projects[0]) editRoutes(deps, { app: app.id, kind: ANY_KIND, spaces: [pathSaid(place.space)], to: place.to, start: true })
  return { ...place, start: true }
}

/**
 * Where an event goes (`docs/kehikot-connector.md` §2): its kind's route, else the app's `*`; with no route, the target
 * it names; else unplaced in the app's home project. A route is the person's and wins over what the app wrote.
 */
function placing(deps: DeliverDeps, app: ConnectedApp, event: ConnectEvent): Placing | Refused {
  const route = deps.store.routes.for(app.id, event.kind)
  const target = !route && event.target ? parseTarget(event.target) : null
  if (target && !target.ok) return refused(400, `The target does not read: ${target.why}. Nothing was done.`)
  const named = target?.ok ? target.target : null
  const project = projectNamed(deps, app, named?.project ?? null)
  if (project === undefined) return refused(403, CONNECT_REFUSED.project(named?.project ?? '').why)
  if (project === null) return refused(409, 'This app has no project to deliver to: give it one in Settings › Connected apps. Nothing was done.')
  const notes: string[] = []
  const tree = deps.tree(project.path) ?? []
  if (route) {
    const now = route.spaces.map((path) => (route.project === project.id ? spaceNow(tree, path) : null))
    const there = [...new Map(now.flatMap((path) => (path ? [[pathSaid(path), path] as const] : []))).values()]
    const gone = route.spaces.filter((_, n) => !now[n]).map(pathSaid)
    if (gone.length) notes.push(CONNECT_SAYS.routeGone(route.kind, gone.join(', ')))
    else if (!there.length) notes.push(CONNECT_SAYS.routeToArrived(route.kind))
    return { project, routed: true, notes, places: there.length ? there.map((space) => placed(space, route.to, route.start, notes)) : [ARRIVED] }
  }
  const space = named?.space ? spaceNow(tree, named.space) : null
  if (named?.space && !space) notes.push(CONNECT_SAYS.gone(app.name, named.space.join('/') || 'Root'))
  return { project, routed: false, notes, places: [space ? carried(deps, app, project.id, placed(space, named?.to ?? ['inbox'], false, notes)) : ARRIVED] }
}

/** The agents of one place told of its item, and a conversation started when its route says so; what came of it, in words. */
function toAgents(deps: DeliverDeps, app: ConnectedApp, event: ConnectEvent, project: number, place: Destination, item: ConnectItem & { fresh: boolean }, files: readonly { path: string; region?: Region }[]): string[] {
  const now = (deps.clock ?? Date.now)()
  const { space } = place
  if (!place.to.includes('agents') || !space?.length) return []
  if (!item.fresh && item.toldAt !== null && now - item.toldAt < CONNECT_LIMITS.RETELL_MS) return []
  const notes: string[] = []
  const told = deps.tell(project, placeOf(space) as MessagePlace, agentBody(app, event, files, item.count), {
    module: CONNECT_FROM_MODULE,
    name: `App · ${app.name}`,
  })
  if (told.ok) deps.store.told(project, app.id, item.item)
  else notes.push(`The agents were not told: ${told.why}`)
  const started = place.start ? startIfNobody(deps, app, event, { project, space, item: item.item }, files, item.count) : null
  if (started) notes.push(started)
  return notes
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
  const { project, places, notes, routed } = going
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

  const severity = event.severity ?? app.kinds.find((one) => one.kind === event.kind)?.severity ?? 'needs-you'
  const base = clip(`${app.id}~${short(event.group ?? event.id)}`, 100)
  const items = deps.store.record(
    app.id,
    event,
    project.id,
    places.map(({ space, to }, n) => ({
      /* The first place keeps the group's own item, so an item follows its route; each other space has one of its own, by its id. */
      item: n === 0 ? base : `${base}~${short(space?.at(-1) ?? '/')}`,
      kind: event.kind,
      label: clip(event.title, 100),
      detail: notes[0] ?? (space ? (event.body?.split('\n')[0] ?? event.title) : CONNECT_SAYS.notPlacedDetail(app.name)),
      space,
      /* A route to agents only: a quiet line while somebody is there to have it; with nobody there it still needs the person. */
      severity: routed && !to.includes('inbox') && space && deps.starter?.liveIn(project.id, space).length ? ('fyi' as const) : severity,
    })),
  )
  sayList(deps, project.id)
  items.forEach((item, n) => notes.push(...toAgents(deps, app, event, project.id, places[n]!, item, kept.files)))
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
