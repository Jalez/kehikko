import type { ActivityItem } from 'kehikot-module-protocol'

import type { DelegateAsks, DelegateChat, Waiting } from '../../../src/shared/delegating.ts'
import { WHICH_WORDS } from '../../../src/shared/delegating.ts'
import type { Entry } from '../../../src/shared/inbox.ts'
import { TURN_SAYS, roleOf, sameChat, type Address, type Delegating, type SpaceRole } from './delegating.ts'
import type { Project } from '../../projects/projects.ts'
import type { AgentStarts } from '../agentStarts.ts'
import { markLimited } from './outOfUsage.ts'
import type { ParentRow, ParentStore, WatchRow } from './store.ts'

/**
 * What the person is asked, and told, about who hands out a space's work (Jalez/kehikko#1175): the questions its header
 * shows, and the one Inbox line while the secondary agent takes over, or nobody does. Read from the same row and roles
 * the parent tools are held to (`Delegating`).
 */

interface AskDeps {
  store: ParentStore
  delegating: Delegating
  entries(project: number): readonly Entry[]
  nameOf(module: string): string
  about(one: WatchRow['about']): string
}

/** A conversation as the person knows it: its newest line's title, its agent, when it last moved. */
function chatOf(deps: AskDeps, project: number, one: Address): DelegateChat {
  const mine = deps.entries(project).filter((entry) => entry.closed === null && entry.session && sameChat(one, { module: entry.module, session: entry.session }))
  const newest = [...mine].sort((a, b) => b.entered - a.entered)[0]
  return { ...one, agent: deps.nameOf(one.module), title: newest?.label || WHICH_WORDS.untitled, at: newest ? newest.entered : null }
}

/** What waits in a space for others than one conversation. */
function waitingFor(deps: AskDeps, row: ParentRow, to: Address | null): Waiting {
  const queued = deps.store.queued(row.id).filter((one) => !sameChat(one.start.owner, to))
  const watches = deps.store.openWatches(row.id).filter((one) => !sameChat(one.owner, to))
  const from = queued[0]?.start.owner ?? watches[0]?.owner ?? null
  return {
    from: from ? { module: from.module, session: from.session } : null,
    agent: from ? deps.nameOf(from.module) : null,
    queued: queued.map((one) => ({ id: one.id, title: one.start.title })),
    watches: watches.map((one) => ({ id: one.id, about: `${deps.about(one.about)}, when ${one.when}` })),
  }
}

export function delegateAsks(deps: AskDeps, row: ParentRow): DelegateAsks | null {
  const { delegating } = deps
  const role = delegating.role(row.project, row.space)
  const asks: DelegateAsks = {}
  const several = delegating.several(row)
  if (several && role) {
    asks.which = {
      agent: deps.nameOf(several.module),
      role: roleOf(role, several.module),
      chats: several.chats.map((one) => chatOf(deps, row.project, one)),
      owner: row.module && row.session ? { module: row.module, session: row.session } : null,
      waiting: waitingFor(deps, row, null),
    }
  } else if (row.module && row.session) {
    const to = { module: row.module, session: row.session }
    const waiting = waitingFor(deps, row, to)
    if (waiting.queued.length || waiting.watches.length) asks.left = { to: chatOf(deps, row.project, to), waiting, returns: !!role?.standIn && waiting.from?.module === role.primary }
  }
  if (role?.out && !role.standIn && role.kehikko) {
    asks.takeOver = { out: deps.nameOf(role.primary), kehikko: role.kehikko, agents: delegating.others(role).map((module) => ({ module, name: deps.nameOf(module) })) }
  }
  return Object.keys(asks).length ? asks : null
}

const TURN_KEY = 'stand-in:'

/**
 * A turn that moved between the primary and the secondary is told to each conversation once: the one that takes over,
 * and both when it is handed back. Kept in `parent_seen`, so a restart tells nothing again.
 */
function tellTurn(
  deps: Pick<AskDeps, 'store' | 'delegating' | 'nameOf'> & { say(to: Address, body: string): void },
  row: ParentRow,
  name: string,
): void {
  const { store, delegating, nameOf } = deps
  const role = delegating.role(row.project, row.space)
  const told = store.toldKeys(row.id, TURN_KEY)
  if (role?.standIn) {
    const to = delegating.next(row)
    if (!to || to.module !== role.standIn) return
    const key = `${TURN_KEY}${JSON.stringify([to.module, to.session])}`
    if (told.includes(key)) return
    if (told.length) store.untell(row.id, told)
    store.tell(row.id, [key])
    deps.say(to, TURN_SAYS.takesOver(name, nameOf(role.primary), roleOf(role, to.module)))
    return
  }
  if (!told.length) return
  store.untell(row.id, told)
  if (!role || role.out) return
  const back = delegating.next(row)
  for (const key of told) {
    const [module, session] = JSON.parse(key.slice(TURN_KEY.length)) as [string, string]
    if (back?.module === module) continue
    deps.say({ module, session }, TURN_SAYS.handsBack(name, nameOf(role.primary)))
    if (back) deps.say(back, TURN_SAYS.back(name, nameOf(module), roleOf(role, module)))
  }
}

/** The Inbox's one line per kehikko whose primary is out: who does its work meanwhile, or that the person is asked. */
function turnItems(rows: readonly { row: ParentRow; role: SpaceRole | null; name: string }[], nameOf: (module: string) => string): ActivityItem[] {
  const said = new Map<string, ActivityItem>()
  for (const { row, role, name } of rows) {
    if (!role?.out || !role.kehikko) continue
    const id = `out:${role.kehikko.id}:${role.primary}`
    if (said.has(id)) continue
    const [out, group] = [nameOf(role.primary), 'Out of usage']
    const place = row.space.length ? { epic: row.space[0]!, ...(row.space.length > 1 ? { parts: [row.space[1]!] } : {}), space: [...row.space] } : undefined
    said.set(
      id,
      role.standIn
        ? { id, state: 'done', label: `${nameOf(role.standIn)} takes over while ${out} is out of usage`, detail: `On ${role.kehikko.name}, ${nameOf(role.standIn)}, the ${roleOf(role, role.standIn)} agent, hands out the work and does what is started. ${out} does again when its limit resets.`, group, since: role.since, ...(place ? { place } : {}) }
        : { id, state: 'attention', label: `${out} is out of usage. Who takes over?`, detail: `No other agent takes over on ${role.kehikko.name}. Choose one with “${WHICH_WORDS.open}” in ${name}’s header, or wait until ${out}’s limit resets.`, group, since: role.since, ...(place ? { place } : {}) },
    )
  }
  return [...said.values()]
}

interface TurnsDeps extends Pick<AskDeps, 'store' | 'delegating' | 'entries' | 'nameOf'> {
  starts: AgentStarts
  out?(module: string): number | null
  say?(project: number, to: Address, body: string): unknown
  said(project: Project, space: readonly string[]): string
}

export class Turns {
  readonly #said = new Map<number, string>()
  constructor(private readonly deps: TurnsDeps) {}

  items(project: Project): ActivityItem[] {
    const { store, delegating, nameOf, said } = this.deps
    const rows = store.all(project.id).filter((row) => row.module && !row.off)
    return turnItems(rows.map((row) => ({ row, role: delegating.role(project.id, row.space), name: said(project, row.space) })), nameOf)
  }

  /**
   * The runs a usage limit ended are marked, and a turn that moved between the primary and the secondary is told once.
   * Whether the Inbox and the page have something to say again.
   */
  look(project: Project): boolean {
    const { store, delegating, starts, entries } = this.deps
    if (!this.deps.out) return false
    const moved = markLimited(store.db, starts, project.id, entries(project.id))
    for (const had of store.all(project.id)) {
      if (!had.module || had.off || had.stoppedAt !== null) continue
      const row = delegating.settle(had)
      tellTurn({ ...this.deps, say: (to, body) => void this.deps.say?.(project.id, to, body) }, row, this.deps.said(project, row.space))
    }
    const said = JSON.stringify(this.items(project))
    const same = (this.#said.get(project.id) ?? '[]') === said
    this.#said.set(project.id, said)
    return moved || !same
  }
}
