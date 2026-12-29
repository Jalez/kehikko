import type { Database } from 'bun:sqlite'
import { LIMITS, type ActivityItem } from 'kehikot-module-protocol'

import {
  CLEARING_ACTS,
  CLEARING_BY,
  CLEARING_CHOICES,
  CLEARING_LIMITS,
  CLEARING_MODULE,
  clearable,
  clearedId,
  closedId,
  itemsWord,
  keyOf,
  keyText,
  plainText,
  proposalId,
  recordOf,
} from '../../src/shared/clearing.ts'
import { isHostQuestion, moduleSaid } from '../../src/shared/hostIds.ts'
import { buttonWhere } from '../../src/shared/inboxLine.ts'
import { byName, isDismissed, isOpen, type Entry } from '../../src/shared/inbox.ts'
import { at, json, type RouteTable } from '../base/routes.ts'
import type { Here } from '../messages/doorPlaces.ts'
import type { Inbox } from './inbox.ts'
import { OWNER_SAYS, ownerOf, ownsItem, type Owner } from './owner.ts'

/**
 * An agent clearing items from the person's Inbox: the two narrow ways the person allowed, and nothing more.
 * Words and pure rules: `src/shared/clearing.ts`.
 *
 *  - `close_my_items` (`close`): a conversation puts away items ITS OWN conversation raised. Who it is comes
 *    only from the place token as the host resolved it (`Here`, `via: 'token'`: the token's module and its
 *    record's conversation) — never from anything the call says. Only open entries of THAT project whose
 *    module is the token's module and whose `session` is that conversation; never the host's own. Each is
 *    dismissed with an `inbox_moves` act `closed by its conversation` (`Inbox.clearFor`), which Earlier says
 *    with who; the host's own item "<agent> closed N items its conversation raised" carries Undo.
 *  - `propose_clearing` (`propose`): for anything else the conversation only proposes. The host files ONE
 *    item of its own (`proposal:<n>`, `HOST_QUESTIONS`) naming the conversation and listing the items, with
 *    Clear them / Keep them. Only the person's answer (`POST /host/inbox/answer`, the page's, on a fresh
 *    press) clears — and then only the items still as they were proposed: one that changed state since
 *    (needs the person again) is left, and the person is told. Undo after. Dismissing the proposal declines it.
 *    One open proposal per conversation, which a second call adds to (asked again, so a press on what the
 *    person saw before is refused); `PER_HOUR` new ones per project an hour; keys that name nothing, or the
 *    host's own items, are refused in words.
 *  - Undo (`POST /host/inbox/clearing/undo`, page-only, on the person's press; `inbox.undo` on the host's
 *    "closed" / "cleared" item): what is still put away as it was cleared is shown again.
 *
 * The record is `inbox_clearings` in `frame.sqlite`, per project: it outlives a restart, and a proposal
 * is answered after one. What an agent wrote (`why`) is text: one line, clipped, never markup.
 */

export const CLEARING_ROUTES = {
  undo: { method: 'POST', path: '/host/inbox/clearing/undo', pageOnly: true },
} as const satisfies RouteTable

export interface ClearingDeps {
  db: Database
  inbox: Inbox
  /** A module's registered name: the host names no module itself. */
  nameOf(module: string): string | null
  /** A project's Inbox moved: pages read it again. */
  changed(project: number, rev: number): void
  /**
   * Tell the conversation that proposed what the person answered, as Kehikot's report to it alone (#1112): what was
   * cleared and what was left, so it says so in its conversation and never asks the person again.
   */
  tell?(project: number, to: { module: string; session: string }, body: string): void
  now?: () => number
}

/** One item a record names, as it was when named. `by` is who said it, `label` its words. */
interface Held {
  start?: number
  module: string
  id: string
  entered: number
  state: string
  label: string
  by: string
}

type Status = 'open' | 'done' | 'accepted' | 'declined' | 'undone'

interface Record {
  id: number
  project: number
  kind: 'closed' | 'proposed'
  module: string
  session: string
  name: string
  why: string
  items: Held[]
  at: number
  status: Status
  settled: number | null
  cleared: number
  left: number
}

interface Row extends Omit<Record, 'items'> {
  items: string
}

/** The conversation calling, from its place token as the host resolved it (`ownerOf`), with its module's name. */
type Caller = Owner & { name: string }

/** An answer in words; a proposal's names its line in the Inbox (`line`), which the tool opens for the person. */
type Said = { ok: true; said: string; line?: { module: string; id: string } } | { ok: false; why: string }

export const CLEARING_SAYS = {
  noSession: OWNER_SAYS.noSession,
  noConversation: OWNER_SAYS.noConversation,
  noPress: 'Undo is done only on the person’s own press, and none came with it. Nothing was changed.',
  noRecord: 'That is not something an agent cleared, or it was taken back already. Nothing was changed.',
  noProposal: 'That proposal was answered already or is no longer open. Nothing was cleared.',
  notAChoice: `Answer with ${CLEARING_CHOICES.yes} or ${CLEARING_CHOICES.no}.`,
} as const

export function ensureClearing(db: Database): void {
  db.exec(`
    -- What an agent closed of its own conversation, or proposed clearing, per project (clearing.ts).
    create table if not exists inbox_clearings (
      id       integer primary key autoincrement,
      project  integer not null references projects(id) on delete cascade,
      kind     text    not null,
      module   text    not null,
      session  text    not null,
      name     text    not null,
      why      text    not null default '',
      items    text    not null,
      at       integer not null,
      status   text    not null,
      settled  integer,
      cleared  integer not null default 0,
      left     integer not null default 0
    );
    create index if not exists inbox_clearings_by_project on inbox_clearings (project, status);
  `)
}

const quote = (text: string, max: number): string => `“${plainText(text, max)}”`

const isHeld = (one: unknown): one is Held => {
  const held = one as Partial<Held> | null
  return typeof held === 'object' && held !== null && typeof held.module === 'string' && typeof held.id === 'string' && typeof held.entered === 'number' && typeof held.state === 'string'
}

function heldOf(value: string): Held[] {
  try {
    const read: unknown = JSON.parse(value)
    return Array.isArray(read) ? read.filter(isHeld) : []
  } catch {
    return []
  }
}

const heldFrom = (entry: Entry): Held => ({ module: entry.module, id: entry.id, entered: entry.entered, state: entry.state, label: entry.label, by: byName(entry) })

/** At most ten refusals, said in one sentence. */
const refusals = (list: readonly string[]): string => `${list.slice(0, 10).join('; ')}${list.length > 10 ? `; and ${list.length - 10} more` : ''}`

/** The items of a record, numbered, within `max` characters. */
function listing(items: readonly Held[], max: number): string {
  const lines: string[] = []
  let used = 0
  for (const [i, held] of items.entries()) {
    const line = `${i + 1}. ${plainText(held.by, 40)}: ${quote(held.label, 60)}`
    if (used + line.length + 1 > max - 24) {
      lines.push(`and ${items.length - i} more`)
      break
    }
    lines.push(line)
    used += line.length + 1
  }
  return lines.join('\n')
}

/** An open proposal as the host's own question. */
function proposalItem(record: Record): ActivityItem {
  const n = record.items.length
  const label = plainText(`${record.name} proposes clearing ${itemsWord(n)}`, LIMITS.ACTIVITY_LABEL)
  const head = `${plainText(record.name, 60)}’s conversation ${plainText(record.session.slice(0, 12), 12)} proposes clearing ${n === 1 ? 'this item' : `these ${n} items`} from your Inbox. Its reason, in its words: ${quote(record.why, CLEARING_LIMITS.WHY)}`
  const text = `${head}\n${listing(record.items, LIMITS.ACTIVITY_QUESTION - head.length - 1)}`
  return {
    id: proposalId(record.id),
    state: 'attention',
    priority: 'low',
    label,
    detail: plainText(`Its reason: ${quote(record.why, CLEARING_LIMITS.WHY)}`, LIMITS.ACTIVITY_DETAIL),
    since: record.at,
    question: { text: text.slice(0, LIMITS.ACTIVITY_QUESTION), choices: [CLEARING_CHOICES.yes, CLEARING_CHOICES.no], to: { module: CLEARING_MODULE, session: proposalId(record.id) } },
  } as ActivityItem
}

/** What a closing or an accepted proposal put away, said once, low, with Undo (`clearingAfter`). */
function clearedItem(record: Record): ActivityItem {
  const closed = record.kind === 'closed'
  const start = record.items[0]?.start
  const label = start ? `${record.name} retired a request from start ${start}` : closed ? `${record.name} closed ${itemsWord(record.cleared)} its conversation raised` : `Cleared ${itemsWord(record.cleared)} ${record.name} proposed`
  const left = `${itemsWord(record.left)} needed you again since it was proposed, and ${record.left === 1 ? 'was' : 'were'} left in your Inbox.`
  const detail = closed && record.why ? `Its reason: ${quote(record.why, CLEARING_LIMITS.WHY)}` : !closed && record.left ? left : 'Earlier lists which.'
  return {
    id: closed ? closedId(record.id) : clearedId(record.id),
    state: 'done',
    priority: 'low',
    label: plainText(label, LIMITS.ACTIVITY_LABEL),
    detail: plainText(detail, LIMITS.ACTIVITY_DETAIL),
    since: record.settled ?? record.at,
  } as ActivityItem
}

/** The caller of a tool, by THE rule of whose items are whose (`ownerOf`); or why there is none. */
function callerOf(here: Here | null | undefined, nameOf: (module: string) => string): Caller | { why: string } {
  const owner = ownerOf(here)
  return 'why' in owner ? owner : { ...owner, name: nameOf(owner.module) }
}

/** Why one key may not be proposed, or null when it may. */
function proposalRefusal(entry: Entry | null, shown: string): string | null {
  if (!entry) return `${shown} names no item in this project`
  if (!clearable(entry)) return `${shown} is Kehikot’s own; it is not cleared this way`
  if (!isOpen(entry)) return `${shown} is no longer open`
  if (isDismissed(entry)) return `${shown} is put away already`
  return null
}

/** The `why` of a call: text within the limit, or the refusal. */
function whyOf(raw: unknown, required: boolean, nothing: string): { why: string } | { refused: string } {
  if (raw !== undefined && typeof raw !== 'string') return { refused: `why is one sentence of text. ${nothing}` }
  const why = typeof raw === 'string' ? raw.trim() : ''
  if (required && !why) return { refused: `why is one sentence the person reads: why these can go. ${nothing}` }
  if (why.length > CLEARING_LIMITS.WHY) return { refused: `why is at most ${CLEARING_LIMITS.WHY} characters. ${nothing}` }
  return { why }
}

export class Clearings {
  readonly #db: Database
  readonly #inbox: Inbox
  readonly #deps: ClearingDeps
  readonly #now: () => number

  constructor(deps: ClearingDeps) {
    this.#db = deps.db
    this.#inbox = deps.inbox
    this.#deps = deps
    this.#now = deps.now ?? Date.now
    ensureClearing(deps.db)
  }

  /* ---- the record ---- */

  #one(id: number): Record | null {
    const row = this.#db.query<Row, [number]>('select * from inbox_clearings where id = ?').get(id)
    return row ? { ...row, items: heldOf(row.items) } : null
  }

  #ofProject(project: number): Record[] {
    return this.#db
      .query<Row, [number]>('select * from inbox_clearings where project = ? order by id')
      .all(project)
      .map((row) => ({ ...row, items: heldOf(row.items) }))
  }

  #setStatus(id: number, status: Status, more: { cleared?: number; left?: number; items?: Held[] } = {}): void {
    this.#db
      .query('update inbox_clearings set status = ?, settled = ?, cleared = coalesce(?, cleared), left = coalesce(?, left), items = coalesce(?, items) where id = ?')
      .run(status, this.#now(), more.cleared ?? null, more.left ?? null, more.items ? JSON.stringify(more.items) : null, id)
  }

  #file(caller: Caller, kind: Record['kind'], items: Held[], why: string, status: Status, cleared = 0): number {
    const now = this.#now()
    return this.#db
      .query<{ id: number }, [number, string, string, string, string, string, string, number, string, number | null, number]>(
        `insert into inbox_clearings (project, kind, module, session, name, why, items, at, status, settled, cleared)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) returning id`,
      )
      .get(caller.project, kind, caller.module, caller.session, caller.name, plainText(why, CLEARING_LIMITS.WHY), JSON.stringify(items), now, status, status === 'open' ? null : now, cleared)!.id
  }

  #caller(here: Here | null | undefined): Caller | { why: string } {
    return callerOf(here, (module) => moduleSaid(module, this.#deps.nameOf(module)))
  }

  /* ---- what the host's own list says ---- */

  /** A proposal whose item the person dismissed is declined: they put it away. */
  #settle(project: number): void {
    for (const record of this.#ofProject(project)) {
      if (record.kind !== 'proposed' || record.status !== 'open') continue
      const entry = this.#inbox.entry(project, CLEARING_MODULE, proposalId(record.id))
      if (entry && isOpen(entry) && isDismissed(entry)) this.#setStatus(record.id, 'declined')
    }
  }

  /** The host's own list for a project, as the records say it now: open proposals, and what was put away within its Undo. */
  say(project: number): void {
    this.#settle(project)
    const since = this.#now() - CLEARING_LIMITS.UNDO_MS
    const items: ActivityItem[] = []
    for (const record of this.#ofProject(project)) {
      if (record.kind === 'proposed' && record.status === 'open') items.push(proposalItem(record))
      else if ((record.status === 'done' || record.status === 'accepted') && record.cleared > 0 && (record.settled ?? record.at) > since) items.push(clearedItem(record))
    }
    const out = this.#inbox.report(project, CLEARING_MODULE, CLEARING_BY, items, { origin: 'host' })
    this.#deps.changed(project, out.rev)
  }

  /** On start, and now and then: every project that holds a record or an open item of the list says it again (what outlived a restart, what is past its Undo). */
  restate(): void {
    const projects = this.#db
      .query<{ project: number }, [string]>(
        `select project from inbox_clearings where status in ('open', 'done', 'accepted')
         union select project from inbox_items where module = ? and closed is null`,
      )
      .all(CLEARING_MODULE)
      .map((row) => row.project)
    for (const project of new Set(projects)) {
      try {
        this.say(project)
      } catch (error) {
        console.warn(`kehikko: the Inbox's clearings of project ${project} could not be said: ${(error as Error).message}`)
      }
    }
  }

  /* ---- an agent's two tools ---- */

  /** The open items the caller's own conversation raised, narrowed to `ids` when given; or why not. */
  #own(caller: Caller, ids: unknown): Entry[] | { refused: string } {
    /* THE rule `read_inbox` marks "raised by this conversation" by (`ownsItem`). */
    const own = this.#inbox.open(caller.project).filter((one) => ownsItem(caller, caller.project, one))
    if (ids === undefined) return own
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500) {
      return { refused: 'ids is a list of 1 to 500 keys as read_inbox prints them ("<module>/<item id>"), or left out for all of yours. Nothing was closed.' }
    }
    const refused: string[] = []
    const keys = new Set<string>()
    for (const raw of ids) {
      const key = keyOf(raw)
      const found = key ? own.find((one) => one.module === key.module && one.id === key.id) : undefined
      if (found) keys.add(keyText(found))
      else refused.push(`${JSON.stringify(plainText(String(raw), 80))} is not an open item your own conversation raised`)
    }
    if (refused.length) return { refused: `${refusals(refused)}. Only items your own conversation raised are closed here; propose_clearing proposes the rest to the person. Nothing was closed.` }
    return own.filter((one) => keys.has(keyText(one)))
  }

  /** Only after the orchestrator verified the exact parent, start and decision. */
  retire(here: Here | null | undefined, start: number, entry: Entry, reason: unknown) {
    const caller = this.#caller(here)
    const why = whyOf(reason, true, 'Nothing was retired.')
    if ('why' in caller || 'refused' in why || !plainText(why.why, CLEARING_LIMITS.WHY).trim())
      return { failed: true, text: 'Give a short reason in why. Nothing was retired.' }
    const held = [{ ...heldFrom(entry), start }]
    const out = this.#db.transaction(() => {
      const result = this.#inbox.clearFor(caller.project, held, CLEARING_ACTS.retired, caller.name)
      if (result.cleared.length) this.#file(caller, 'closed', held, why.why, 'done', 1)
      return result
    })()
    if (!out.cleared.length) return { failed: true, text: 'Request changed. Nothing was retired.' }
    this.#deps.changed(caller.project, out.rev)
    this.say(caller.project)
    return { failed: false, text: 'Retired one request. The person can undo it. No answer was sent and the run was left alone.' }
  }

  /** `close_my_items`: put away the open items the calling conversation itself raised; `ids` narrows to some of them. */
  close(here: Here | null | undefined, args: { ids?: unknown; why?: unknown }): Said {
    const caller = this.#caller(here)
    if ('why' in caller) return { ok: false, why: caller.why }
    const why = whyOf(args.why, false, 'Nothing was closed.')
    if ('refused' in why) return { ok: false, why: why.refused }
    const chosen = this.#own(caller, args.ids)
    if ('refused' in chosen) return { ok: false, why: chosen.refused }
    if (!chosen.length) return { ok: true, said: 'Your conversation has no open item in the person’s Inbox in this project. Nothing was closed.' }
    const held = chosen.map(heldFrom)
    const out = this.#inbox.clearFor(caller.project, held, CLEARING_ACTS.closed, caller.name)
    if (!out.cleared.length) return { ok: true, said: 'None of them was still as it was. Nothing was closed.' }
    const done = new Set(out.cleared.map(keyText))
    this.#file(caller, 'closed', held.filter((one) => done.has(keyText(one))), why.why, 'done', out.cleared.length)
    this.#deps.changed(caller.project, out.rev)
    this.say(caller.project)
    return {
      ok: true,
      said: `Closed ${itemsWord(out.cleared.length)} your conversation raised: ${out.cleared.map((one) => JSON.stringify(keyText(one))).join(', ')}. The person sees them in Earlier as closed by its own conversation, and can undo it. If your module reports one again in a new state, it comes back.`,
    }
  }

  /** The caller's own open proposal, which a second call adds to (#746); null for none. */
  #openOf(caller: Caller): Record | null {
    return this.#ofProject(caller.project).find((one) => one.kind === 'proposed' && one.status === 'open' && one.module === caller.module && one.session === caller.session) ?? null
  }

  /** Why the caller may not file a new proposal now (`PER_HOUR` per project), or null. */
  #paced(caller: Caller): string | null {
    const records = this.#ofProject(caller.project)
    const lately = records.filter((one) => one.kind === 'proposed' && one.at > this.#now() - CLEARING_LIMITS.HOUR_MS).length
    if (lately >= CLEARING_LIMITS.PER_HOUR) {
      return `This project had ${CLEARING_LIMITS.PER_HOUR} proposals to clear in the last hour, the most it takes. Tell the person in this conversation instead. Nothing was proposed.`
    }
    return null
  }

  /** The items `ids` name in the caller's project, each once; or every refusal, in words. */
  #proposed(project: number, ids: readonly unknown[]): Held[] | { refused: string } {
    const refused: string[] = []
    const held: Held[] = []
    for (const raw of ids) {
      const shown = JSON.stringify(plainText(String(raw), 80))
      const key = keyOf(raw)
      const entry = key ? this.#inbox.entry(project, key.module, key.id) : null
      const why = key ? proposalRefusal(entry, shown) : `${shown} is not a key ("<module>/<item id>", as read_inbox prints it)`
      if (why) refused.push(why)
      else if (!held.some((one) => one.module === entry!.module && one.id === entry!.id)) held.push(heldFrom(entry!))
    }
    return refused.length ? { refused: `${refusals(refused)}. Nothing was proposed: read_inbox prints each open item’s key.` } : held
  }

  /** `propose_clearing`: file ONE proposal of the host's own for the person; nothing is cleared. */
  propose(here: Here | null | undefined, args: { ids?: unknown; why?: unknown }): Said {
    const caller = this.#caller(here)
    if ('why' in caller) return { ok: false, why: caller.why.replace('Nothing was cleared.', 'Nothing was proposed.') }
    if (!Array.isArray(args.ids) || args.ids.length === 0 || args.ids.length > CLEARING_LIMITS.IDS) {
      return { ok: false, why: `ids is a list of 1 to ${CLEARING_LIMITS.IDS} keys as read_inbox prints them ("<module>/<item id>"). Nothing was proposed.` }
    }
    const why = whyOf(args.why, true, 'Nothing was proposed.')
    if ('refused' in why) return { ok: false, why: why.refused }
    this.#settle(caller.project)
    const open = this.#openOf(caller)
    const paced = open ? null : this.#paced(caller)
    if (paced) return { ok: false, why: paced }
    const held = this.#proposed(caller.project, args.ids)
    if ('refused' in held) return { ok: false, why: held.refused }
    if (open) return this.#addTo(open, held, why.why)
    const id = this.#file(caller, 'proposed', held, why.why, 'open')
    this.say(caller.project)
    return {
      ok: true,
      said: `Proposed to the person: clearing ${itemsWord(held.length)}, as ONE item in their Inbox by Kehikot that names your conversation (proposal ${id}). Nothing was cleared: the person clears them with one press, or keeps them, and that press is their decision — do not ask them to approve it in this conversation as well. Items that need them again by then are left. You are told what they did. ${buttonWhere({ module: CLEARING_MODULE, id: proposalId(id) }, plainText(`${caller.name} proposes clearing ${itemsWord(held.length)}`, LIMITS.ACTIVITY_LABEL), CLEARING_CHOICES.yes)}`,
      line: { module: CLEARING_MODULE, id: proposalId(id) },
    }
  }

  /**
   * More items for the caller's open proposal (#746), instead of a second one: the new ones are added, each once,
   * up to `IDS` in all, and its reason gains the new one. It is asked again (`at` moves, so its `entered` does): an
   * answer the person pressed on the proposal as it was is refused as out of date (`inboxRoutes.ts`), and nothing
   * they did not see is cleared. Still only the person's press clears.
   */
  #addTo(record: Record, held: readonly Held[], why: string): Said {
    const fresh = held.filter((one) => !record.items.some((had) => had.module === one.module && had.id === one.id))
    if (!fresh.length) return { ok: true, said: `Every one of them is in your open proposal (proposal ${record.id}) already. Nothing was added.` }
    if (record.items.length + fresh.length > CLEARING_LIMITS.IDS) {
      return { ok: false, why: `Your open proposal names ${itemsWord(record.items.length)}; one proposal names at most ${CLEARING_LIMITS.IDS}. Nothing was added.` }
    }
    const items = [...record.items, ...fresh]
    const reason = why && why !== record.why ? plainText(`${record.why} Also: ${why}`, CLEARING_LIMITS.WHY) : record.why
    this.#db.query('update inbox_clearings set items = ?, why = ?, at = ? where id = ?').run(JSON.stringify(items), reason, Math.max(this.#now(), record.at + 1), record.id)
    this.say(record.project)
    return {
      ok: true,
      said: `Added ${itemsWord(fresh.length)} to your open proposal (proposal ${record.id}), which now names ${itemsWord(items.length)}. Nothing was cleared: the person clears them with one press, or keeps them, and that press is their decision. You are told what they did.`,
      line: { module: CLEARING_MODULE, id: proposalId(record.id) },
    }
  }

  /* ---- the person ---- */

  /** The person's answer to a proposal (`hostAnswer`): Clear them clears what is still as it was; Keep them declines. */
  async answer(project: number, entry: Entry, text: string): Promise<Said> {
    const found = isHostQuestion(entry, 'answer') && entry.module === CLEARING_MODULE ? recordOf(entry.id) : null
    const record = found && found.kind === 'proposal' ? this.#one(found.record) : null
    if (!record || record.project !== project || record.kind !== 'proposed' || record.status !== 'open') return { ok: false, why: CLEARING_SAYS.noProposal }
    if (text === CLEARING_CHOICES.no) {
      this.#setStatus(record.id, 'declined')
      this.say(project)
      this.#tell(record, `The person pressed ${CLEARING_CHOICES.no} on your proposal ${record.id}: nothing was cleared. Leave those items; do not propose them again unless they ask.`)
      return { ok: true, said: 'Kept. Nothing was cleared.' }
    }
    if (text !== CLEARING_CHOICES.yes) return { ok: false, why: CLEARING_SAYS.notAChoice }
    const out = this.#inbox.clearFor(project, record.items, CLEARING_ACTS.cleared, record.name)
    const left = record.items.length - out.cleared.length
    const done = new Set(out.cleared.map(keyText))
    this.#setStatus(record.id, 'accepted', { cleared: out.cleared.length, left, items: record.items.filter((one) => done.has(keyText(one))) })
    this.#deps.changed(project, out.rev)
    this.say(project)
    const leftSaid = left ? ` ${itemsWord(left)} needed you again since it was proposed, and ${left === 1 ? 'was' : 'were'} left.` : ''
    this.#tell(
      record,
      `The person pressed ${CLEARING_CHOICES.yes} on your proposal ${record.id}: ${itemsWord(out.cleared.length)} cleared${out.cleared.length ? ` (${out.cleared.map((one) => keyText(one)).join(', ')})` : ''}.`
        + (left ? ` ${itemsWord(left)} needed them again since you proposed it and ${left === 1 ? 'was' : 'were'} left.` : '')
        + ' Their conversations are untouched, and the person can undo it. Say so in your conversation if it is waiting on this; nothing more is needed from them.',
    )
    return { ok: true, said: `Cleared ${itemsWord(out.cleared.length)}.${leftSaid} Undo shows them again.` }
  }

  /** Kehikot's report of the person's answer to the conversation that proposed: it, and nobody else. Never fails the answer. */
  #tell(record: Record, body: string): void {
    try {
      this.#deps.tell?.(record.project, { module: record.module, session: record.session }, plainText(body, 1_800))
    } catch (error) {
      console.warn(`kehikko: the answer to proposal ${record.id} was not told to its conversation: ${(error as Error).message}`)
    }
  }

  /** The record a host's "closed" / "cleared" item stands for, while it may still be undone. */
  #undoable(project: number, module: string, id: string): Record | null {
    const entry = this.#inbox.entry(project, module, id)
    const found = entry && isOpen(entry) && isHostQuestion(entry, 'undo') ? recordOf(entry.id) : null
    const record = found ? this.#one(found.record) : null
    if (!found || !record || record.project !== project) return null
    const fits = found.kind === 'closed' ? record.kind === 'closed' && record.status === 'done' : record.kind === 'proposed' && record.status === 'accepted'
    return fits ? record : null
  }

  /** The person's Undo of what a conversation closed or a proposal cleared: what is still put away as it was cleared is shown again. */
  undo(project: number, module: string, id: string): { outcome: 'done' | 'declined'; changed: number; why: string } {
    const record = this.#undoable(project, module, id)
    if (!record) return { outcome: 'declined', changed: 0, why: CLEARING_SAYS.noRecord }
    const out = this.#inbox.bringBack(project, record.items)
    this.#setStatus(record.id, 'undone')
    this.#deps.changed(project, out.rev)
    this.say(project)
    return { outcome: 'done', changed: out.changed, why: '' }
  }

  /** `POST /host/inbox/clearing/undo`: the page's alone (`pageOnly`), and only with `pressed: true`. */
  async route(request: Request, url: URL): Promise<Response | null> {
    if (!at(CLEARING_ROUTES.undo, request, url)) return null
    const body = await bodyOf(request)
    if (!body) return json({ ok: false, why: 'The body is a JSON object.' }, 400)
    if (body.pressed !== true) return json({ ok: false, why: CLEARING_SAYS.noPress }, 403)
    const project = typeof body.project === 'number' && Number.isInteger(body.project) && body.project > 0 ? body.project : null
    const module = typeof body.module === 'string' && body.module.length <= 64 ? body.module : null
    const id = typeof body.id === 'string' && body.id.length <= 128 ? body.id : null
    if (project === null || module === null || id === null) return json({ ok: false, why: 'Undo names { project, module, id }.' }, 400)
    return json({ ok: true, result: this.undo(project, module, id) })
  }
}

async function bodyOf(request: Request): Promise<{ project?: unknown; module?: unknown; id?: unknown; pressed?: unknown } | null> {
  try {
    const text = await request.text()
    const read: unknown = text.length <= 4096 ? JSON.parse(text) : null
    return typeof read === 'object' && read !== null && !Array.isArray(read) ? read : null
  } catch {
    return null
  }
}

export const clearingDesk = (deps: ClearingDeps): Clearings => new Clearings(deps)
export type ClearingDesk = Clearings
