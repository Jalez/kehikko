import {
  INBOX_ANSWERED_THERE,
  INBOX_ITEMS_MAX,
  INBOX_NEXT_MS,
  LIMITS,
  ROOT_SPACE_NAME,
  actNeedsPress,
  inboxBatchResult,
  type InboxBatchResult,
  inboxActResult,
  inboxAnswerResult,
  inboxItemSchema,
  inboxLogResult,
  inboxLogRowSchema,
  inboxOpenResult,
  inboxReadResult,
  inboxUseResult,
  inboxNoticesResult,
  inboxNoticeActResult,
  inboxNoticeWriteResult,
  inboxNoticeReplyResult,
  inboxNoticeUseResult,
  inboxAdoptionResult,
  inboxAdoptResult,
  inboxAdoptWithResult,
  inboxUntrackResult,
  inboxUndoResult,
  isModuleIcon,
  methodParams,
  placeIsRoot,
  type InboxItem,
  type InboxNextKey,
  type InboxLogResult,
  type InboxLogRow,
  type InboxReadResult,
  type InboxScope,
} from 'kehikot-module-protocol'

import { placePieces, type Namer } from '../shared/activity.ts'
import {
  PROJECT_GROUP,
  STATE_WORDS,
  aboutProject,
  answeredWords,
  byName,
  closedWords,
  finishedWords,
  foundKey,
  inScope,
  isLive,
  isOffer,
  isShown,
  placeLines,
  PLACE_UNKNOWN,
  threadOf,
  wasWords,
  type Entry,
  type Found,
  type HereAt,
  type LogRow,
} from '../shared/inbox.ts'
import { mayMute, mayMuteModule } from './inboxUse.ts'
import { isHostEntry, isHostQuestion, moduleSaid } from '../shared/hostIds.ts'
import { ADOPT_BY_SKILL } from '../shared/adoption.ts'
import { BATCH_MODULE } from '../shared/batches.ts'
import { clearedWords, clearingAfter } from '../shared/clearing.ts'
import { PARENT_INBOX_MODULE, parentActAfter } from '../shared/orchestrator.ts'
import { proposalOf } from '../shared/noticeBoard.ts'
import { TRACKER_NOTICES_MODULE, notInAnEpic } from '../shared/trackerNotices.ts'
import { noticesSaid, type NoticesDoor } from './noticesDoor.ts'
import type { Said } from './inboxClient.ts'
import type { Answer } from './conversation.ts'

/**
 * The person's Inbox, answered to a module's PAGE (protocol 2.79.0, `inbox:person`): the record is
 * the server's (`server/inbox/inbox.ts`), the page holds the latest of it (`useInbox`), and this is the
 * one place a frame's `inbox.*` call is turned into what the page already does for the person —
 * read, see, dismiss, forget, answer, go, mute.
 *
 * Only this page answers them (`ANSWERED_BY_THE_VIEW`): none is a server method, so a module's
 * server is refused by the protocol's own schema, and no MCP tool reaches any. Every act but
 * reading and `seen` needs the person's fresh press in the frame (`actNeedsPress`), read when the
 * request arrived; `inbox.open` of the item the host's own Next named is taken for `INBOX_NEXT_MS`
 * after the host told the page (the person's press was the host's shortcut).
 */

/** What the page holds and does, as the door needs it. */
export interface InboxDoor {
  /** The open project's open entries, muted modules left out (`useInbox().open`). */
  entries(): readonly Entry[]
  /** The other projects' live entries. */
  elsewhere(): readonly { project: { id: number; name: string }; entries: readonly Entry[] }[]
  /** Muted modules, named. */
  muted(): readonly { id: string; name: string }[]
  /** How many closed entries the log holds. */
  earlier(): number
  rev(): number
  /** What the host's Next goes to now, in any project. */
  next(): Found | null
  /** Where the frame stands: the space by its ids (`[]` for Root), null when not known. "Here" is it and every space under it. */
  at(): HereAt
  /** The open project's names. */
  names(): Namer
  /** Another project's names, as far as they are known; absent, its items name no space and no kehikko. */
  namesOf?(project: number): Namer
  /** A module as the host knows it: its registered name, and its icon's key. */
  moduleOf?(module: string): { name?: string | null; icon?: string | null } | null
  /** The open project's id. */
  projectId?(): number | null
  /** The time now. Given, a finished thing nobody went to leaves the list for Earlier after a day (`finishedLongAgo`); absent, it stays. */
  now?(): number
  projectName(): string | null
  log(scope: InboxScope, offset: number, limit: number): Promise<{ rows: LogRow[]; more: boolean; total: number } | null>
  act(what: 'seen' | 'dismiss' | 'forget' | 'seen-all', keys: readonly { module: string; id: string }[] | undefined, scope: InboxScope, project?: number): void
  answer(entry: Entry, said: Said, project?: number): Promise<{ ok: true } | { ok: false; why: string }>
  /** Go to an entry's place, as pressing it did. */
  open(entry: Entry, project?: number): void
  use(module: string, on: boolean): void
  /** Whether a project id is one of the person's (another project named by `project`). */
  hasProject(project: number): boolean
  /** The project's notice board (protocol 2.114.0). Absent on a page built without it: the methods are declined. */
  notices?: NoticesDoor
  /** The person's Undo of what an agent closed or a proposal cleared (`server/inbox/clearing.ts`), by the host's own item. */
  clearing?: {
    undo(key: { module: string; id: string }, project?: number): Promise<{ outcome: 'done' | 'declined'; changed: number; why: string }>
  }
  /** The person's Take back of a parent space's act (`act:<n>` in `kehikko.orchestrator`, `parentActItem`), by the host's own item. */
  parents?: {
    takeBack(key: { module: string; id: string }, project?: number): Promise<{ outcome: 'done' | 'declined'; changed: number; why: string }>
  }
  /**
   * Adopting a tracker item no epic names (protocol 2.88.0): the server's answers, by the item's key.
   * Absent on a page built without it: the methods are declined.
   */
  adopting?: {
    /** Each item's line after its last adopt or untrack, by `module\u0000id`, in the open project or another. */
    afters(project?: number): ReadonlyMap<string, { said: string; undo: boolean }>
    untrack(key: { module: string; id: string }, project?: number): Promise<{ outcome: 'done' | 'declined'; changed: number; why: string }>
    undo(key: { module: string; id: string }, project?: number): Promise<{ outcome: 'done' | 'declined'; changed: number; why: string }>
  }
  /**
   * Several refs moved to a space, or no longer tracked, as one act with one Undo (protocol 2.172.0,
   * `server/inbox/batches.ts`). Absent on a page built without it: the methods are declined.
   */
  batches?: {
    adoptMany(params: { refs: readonly string[]; epic: string; parts: readonly string[] }, project?: number): Promise<InboxBatchResult>
    untrackMany(refs: readonly string[], project?: number): Promise<InboxBatchResult>
    undo(id: string, project?: number): Promise<{ outcome: 'done' | 'declined'; changed: number; why: string }>
  }
}

/** The item the host's Next last told a page to go to (its `foundKey`, so its project too), and when; `null` before any. */
export interface NextTold {
  module: string
  key: string
  at: number
}

export const DOOR_SAYS = {
  noPress: 'The Inbox acts only on your own press in this module, and none came with it. Nothing was done.',
  noProject: 'That names no project of yours.',
  noItem: 'That names no open item in the Inbox.',
  muteHost: 'Kehikot’s own lists are not muted here; they have their own settings.',
  noNotices: 'This Kehikot could not read the notice board now.',
  noAdopting: 'This Kehikot does not adopt items into spaces.',
  notAdoptable: 'That names no open item about a change that no space names.',
  noBatches: 'This Kehikot does not act on several references at once.',
} as const

/*
 * The answer is held to the protocol's schema before it goes (`inboxReadResult`, `inboxLogResult`):
 * a module reads it with that schema and refuses the whole answer for one field over its limit. So
 * every string is clipped to its limit with "…", every time is a whole number of ms, a question
 * carries at most the protocol's number of choices, and an item or project that still does not fit
 * is left out with one line naming the field — never sent.
 */

/** A string at most `max` characters long, ending in "…" when it was cut. */
export const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`)

/** A time or count as the protocol takes it: a whole number, never below zero. */
export const whole = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)

/**
 * A question's choices as the protocol carries them: at most `MESSAGE_CHOICES`, each clipped to
 * `MESSAGE_CHOICE`. When there are more, the first ones and the LAST are kept (a last choice is
 * often the way out, which must stay on offer). Each kept choice says which of the
 * original ones it stands for, so an answer by its words finds it.
 */
export function fitChoices<T>(choices: readonly T[], label: (one: T) => string): { label: string; of: T }[] {
  const max = LIMITS.MESSAGE_CHOICES
  const kept = choices.length <= max ? [...choices] : [...choices.slice(0, max - 1), choices[choices.length - 1]!]
  const seen = new Set<string>()
  const out: { label: string; of: T }[] = []
  for (const one of kept) {
    const said = clip(label(one), LIMITS.MESSAGE_CHOICE)
    if (seen.has(said)) continue
    seen.add(said)
    out.push({ label: said, of: one })
  }
  return out
}

/** One line for an item or project left out of an answer: the method, which one, and the field. */
function leftOut(method: string, what: string, issue: { path: PropertyKey[]; message: string } | undefined): void {
  console.warn(`[inbox] ${method}: left out ${what} — ${issue?.path.length ? issue.path.join('.') : 'it'}: ${issue?.message ?? 'malformed'}`)
}

/** An item that fits the protocol's schema, or null (and a line) for one that still does not. */
function fitted(item: InboxItem, method = 'inbox.read'): InboxItem | null {
  const got = inboxItemSchema.safeParse(item)
  if (got.success) return got.data
  leftOut(method, `item ${clip(item.module, 64)}/${clip(item.id, 128)}`, got.error.issues[0])
  return null
}

const placeOf = (entry: Pick<Entry, 'place' | 'module' | 'id' | 'origin'>, names: Namer, projectName: string | null): string => {
  /* A tracker notice of a ref no epic names says so, and where it is: not the project's name. */
  if (isHostEntry(entry) && entry.module === TRACKER_NOTICES_MODULE && entry.place?.epic === undefined && entry.place?.kehikko === undefined) return notInAnEpic(entry.id)
  const { here, epic } = placeLines(entry, names, projectName)
  /* Root (`space: []`) is said by its name, as every other space is. */
  const root = placeIsRoot(entry.place)
  const said = [here, root ? ROOT_SPACE_NAME : epic].filter(Boolean).join(' · ') || projectName || PROJECT_GROUP
  /* A module's item that names no space (or named one the project does not have, held without it): said plainly (#561). */
  return !isHostEntry(entry) && !root && entry.place?.epic === undefined ? `${said} · ${PLACE_UNKNOWN}` : said
}

/** One entry as an `inboxItemSchema` item: the host's words, and nothing of where an answer goes. */
export function itemOf(
  entry: Entry,
  names: Namer,
  at: HereAt,
  projectName: string | null,
  after?: { said: string; undo: boolean },
  from?: { name?: string | null; icon?: string | null } | null,
  /** How many open questions the entry's conversation has in the list read (protocol 2.120.0, `asks.count`). */
  conversation = 1,
): InboxItem {
  const place = placePieces(entry.place, names)
  const icon = from?.icon
  const proposal = proposalOf(entry)
  const detail = entry.detail ? clip(entry.detail, LIMITS.ACTIVITY_DETAIL) : ''
  const label = clip(entry.label, LIMITS.ACTIVITY_LABEL)
  return {
    module: entry.module,
    id: entry.id,
    by: clip(byName(entry, from?.name), LIMITS.TITLE),
    ...(isModuleIcon(icon) ? { icon } : {}),
    state: entry.state,
    ...(entry.named?.says ? { says: clip(entry.named.says, LIMITS.TITLE) } : {}),
    label,
    ...(detail ? { detail } : {}),
    priority: entry.priority,
    where: clip(placeOf(entry, names, projectName), LIMITS.TITLE * 2),
    ...(place ? { place } : {}),
    here: inScope(entry.place, 'here', at),
    project: aboutProject(entry),
    entered: whole(entry.entered),
    seen: false,
    /* Protocol 2.113.0: how fresh it is, for a page to say in words. */
    ...(entry.heard !== undefined ? { heard: whole(entry.heard) } : {}),
    ...(entry.quiet ? { quiet: true as const } : {}),
    /* Protocol 2.120.0: `question` (with its controls) only for a question of the host's own, in its exact table; a module's is `asks`, text, answered in its conversation. */
    ...(entry.question && isHostQuestion(entry, 'answer')
      ? {
          question: {
            text: clip(entry.question.text, LIMITS.ACTIVITY_QUESTION),
            choices: fitChoices(entry.question.choices, (one) => one).map((one) => one.label),
            answered: entry.answered?.entered === entry.entered ? clip(entry.answered.text, LIMITS.MESSAGE_BODY) : null,
          },
        }
      : entry.question && !isHostEntry(entry)
        ? { asks: asksOf(entry, conversation) }
        : {}),
    mutable: mayMute(entry),
    /* An agent's offer (protocol 2.87.0): its press goes there with Go back and closes it. */
    ...(isOffer(entry) ? { go: {} } : {}),
    /* A tracker item no epic names (protocol 2.88.0): Add to an epic, Don't track this. */
    adoptable: adoptable(entry),
    /* A notice its author proposes to keep (protocol 2.114.0): Keep and Decline, at the rev it was filed at. */
    ...(proposal ? { notice: proposal } : {}),
    ...(after?.said ? { after: { said: clip(after.said, LIMITS.REASON), undo: after.undo } } : {}),
  }
}

/**
 * A module's question as the page is shown it (protocol 2.120.0, `asks`): its words, how many its
 * conversation has open, an answer sent from the Inbox before, and the conversation's key — opaque, the
 * same on each of its items, so the page draws them as one row. Nothing of where an answer would go.
 */
function asksOf(entry: Entry, count: number): NonNullable<InboxItem['asks']> {
  const thread = threadOf(entry)
  /* Answered by a parent space's conversation, or by another conversation's message to it (#694): said so, never taken for the person's. */
  const answered = entry.answered?.entered === entry.entered ? clip(entry.answered.by ? answeredWords(entry.answered) : entry.answered.text, LIMITS.MESSAGE_BODY) : ''
  return {
    text: clip(entry.question!.text, LIMITS.ACTIVITY_QUESTION),
    count: Math.max(1, Math.floor(count)),
    ...(answered ? { answered } : {}),
    ...(thread !== null ? { thread: threadKey(thread) } : {}),
  }
}

/** A conversation's key as a page is given it: short, of plain characters, the same for the same conversation. */
function threadKey(thread: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < thread.length; i += 1) {
    const code = thread.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = Math.imul(b ^ code, 0x5bd1e995) >>> 0
  }
  return `c${a.toString(36)}${b.toString(36)}`
}

/** How many open questions each conversation has in a list, by `threadOf`. */
export function conversationCounts(list: readonly Entry[]): (entry: Entry) => number {
  const counts = new Map<string, number>()
  for (const entry of list) {
    const thread = entry.question && isLive(entry) ? threadOf(entry) : null
    if (thread !== null) counts.set(thread, (counts.get(thread) ?? 0) + 1)
  }
  return (entry) => {
    const thread = threadOf(entry)
    return thread === null ? 1 : (counts.get(thread) ?? 1)
  }
}

/** Whether a page may offer to adopt an entry: a tracker notice the host wrote, whose ref no epic names. */
export const adoptable = (entry: Pick<Entry, 'module' | 'id' | 'origin' | 'place'>): boolean => isHostQuestion(entry, 'adopt') && entry.place?.epic === undefined

/** `inbox.read`, from what the page holds: every item held to the protocol's schema, and the whole answer too. */
export function readOf(door: InboxDoor): InboxReadResult {
  const names = door.names()
  const at = door.at()
  const projectName = door.projectName()
  const next = door.next()
  const now = door.now?.()
  /* What finished long ago is in Earlier (`logRows` with the same `now`), not among what is going on. */
  const listed = (entry: Entry): boolean => (now === undefined ? isLive(entry) : isShown(entry, now))
  const items = (list: readonly Entry[], one: (entry: Entry) => InboxItem): InboxItem[] => {
    const out: InboxItem[] = []
    for (const entry of list) {
      if (out.length >= INBOX_ITEMS_MAX) break
      const item = fitted(one(entry))
      if (item) out.push(item)
    }
    return out
  }
  const elsewhere: InboxReadResult['elsewhere'] = []
  for (const { project, entries } of door.elsewhere()) {
    if (elsewhere.length >= 50) break
    if (!Number.isInteger(project.id) || project.id <= 0) {
      leftOut('inbox.read', `another project (${clip(String(project.name), 60)})`, { path: ['elsewhere', 'project', 'id'], message: `not a positive whole number: ${String(project.id)}` })
      continue
    }
    const name = clip(project.name, LIMITS.TITLE)
    const theirs = door.namesOf?.(project.id) ?? NAMELESS
    const after = aftersOf(door.adopting?.afters(project.id))
    const shown = entries.filter(listed)
    const counted = conversationCounts(shown)
    elsewhere.push({
      project: { id: project.id, name },
      items: items(shown, (entry) => ({ ...itemOf(entry, theirs, at, name, after(entry), door.moduleOf?.(entry.module), counted(entry)), here: false })),
    })
  }
  const after = aftersOf(door.adopting?.afters())
  const live = door.entries().filter(listed)
  const counted = conversationCounts(live)
  return {
    rev: whole(door.rev()),
    items: items(live, (entry) => itemOf(entry, names, at, projectName, after(entry), door.moduleOf?.(entry.module), counted(entry))),
    next: next ? nextKeyOf(next, door.projectId?.() ?? null) : null,
    elsewhere,
    earlier: whole(door.earlier()),
    muted: door
      .muted()
      .filter((one) => one.id.length > 0 && one.id.length <= 64)
      .slice(0, 200)
      .map((one) => ({ id: one.id, name: clip(moduleSaid(one.id, one.name), LIMITS.TITLE) })),
  }
}

/** Names nothing: another project's names, before any are known. */
const NAMELESS: Namer = { epic: () => null, part: () => null, kehikko: () => null }

/** An item's line after its last act, from a project's lines; the host's own "closed" / "cleared" item says its Undo (`clearingAfter`), a parent's act its Take back (`parentActAfter`). */
const aftersOf = (lines: ReadonlyMap<string, { said: string; undo: boolean }> | undefined) => (entry: Entry) =>
  clearingAfter(entry) ?? parentActAfter(entry) ?? lines?.get(`${entry.module}\u0000${entry.id}`)

/**
 * What Next goes to as a page is told it (protocol 2.112.0): its key, and its `project` when that is
 * not `open`. Null for one the protocol cannot name.
 */
export function nextKeyOf({ entry, project }: Found, open: number | null): InboxNextKey | null {
  const fits = entry.module.length > 0 && entry.module.length <= 64 && entry.id.length > 0 && entry.id.length <= LIMITS.ACTIVITY_ID
  return fits ? { module: entry.module, id: entry.id, ...(project !== null && project !== open ? { project } : {}) } : null
}

/** Earlier's rows in the protocol's words: at most a page of them, each held to its schema. */
export function logRowsOf(rows: readonly LogRow[], names: Namer, projectName: string | null, moduleOf?: InboxDoor['moduleOf']): InboxLogRow[] {
  const out: InboxLogRow[] = []
  for (const row of rows) {
    if (out.length >= 100) break
    const got = inboxLogRowSchema.safeParse(logRowOf(row, names, projectName, moduleOf?.(row.module)))
    if (got.success) out.push(got.data)
    else leftOut('inbox.log', `row ${clip(row.module, 64)}/${clip(row.id, 128)}`, got.error.issues[0])
  }
  return out
}

/** One Earlier row in the protocol's words. */
export function logRowOf(row: LogRow, names: Namer, projectName: string | null, from?: { name?: string | null; icon?: string | null } | null): InboxLogRow {
  const place = placePieces(row.place, names)
  const icon = from?.icon
  const what = row.kind === 'closed' ? closedWords(row) : row.kind === 'seen' ? finishedWords(row) : row.kind === 'cleared' ? clearedWords(row.act, row.by) : wasWords(row.state)
  return {
    key: row.key,
    module: row.module,
    id: row.id,
    by: clip(byName(row, from?.name), LIMITS.TITLE),
    ...(isModuleIcon(icon) ? { icon } : {}),
    label: clip(row.label, LIMITS.ACTIVITY_LABEL),
    what: clip(what, LIMITS.TITLE),
    where: clip(placeOf(row, names, projectName), LIMITS.TITLE * 2),
    ...(place ? { place } : {}),
    at: whole(row.at),
    priority: row.priority,
  }
}

const ok = (data: unknown): Answer => ({ ok: true, data })
const malformed = (method: string, issue: { path: PropertyKey[]; message: string } | undefined): Answer => ({
  ok: false,
  reason: 'failed',
  error: `${method} was called with something the canvas will not accept: ${issue?.path.length ? issue.path.join('.') : 'params'} — ${issue?.message ?? 'malformed'}.`,
})

/** The refusal each method says when it is declined. */
const declined = (method: string, rawWhy: string): Answer => {
  const why = clip(rawWhy, LIMITS.REASON)
  if (method === 'inbox.notices') return { ok: false, reason: 'failed', error: why }
  if (method === 'inbox.noticeWrite') return ok({ outcome: 'declined', id: null, why })
  if (method === 'inbox.adoption' || method === 'inbox.noticeAct' || method === 'inbox.noticeReply') return ok({ outcome: 'declined', why })
  if (method === 'inbox.adopt') return ok({ outcome: 'declined', said: '', brought: [], why })
  return ok(method === 'inbox.answer' || method === 'inbox.open' || method === 'inbox.adoptWith' ? { outcome: 'declined', why } : { outcome: 'declined', changed: 0, why })
}

/** The entry a key names, in the open project or another. */
/**
 * `inbox.answer`: the person's answer to one of the HOST's own questions (protocol 2.120.0); any other —
 * a module's, from a page opened before the update too — is declined with `INBOX_ANSWERED_THERE`, and
 * nothing is sent.
 */
async function answerQuestion(door: InboxDoor, method: string, params: Record<string, unknown>, project: number | undefined): Promise<Answer> {
  const entry = find(door, String(params.module), String(params.id), project)
  if (!entry?.question) return declined(method, DOOR_SAYS.noItem)
  if (!isHostQuestion(entry, 'answer')) return ok({ outcome: 'declined', why: INBOX_ANSWERED_THERE })
  let said: Said
  if (typeof params.choice === 'string') {
    const shown = fitChoices(entry.question.choices.map((text, index) => ({ text, index })), (one) => one.text)
    const index = shown.find((one) => one.label === params.choice)?.of.index ?? -1
    if (index < 0) return declined(method, 'That is not one of the question’s choices.')
    said = { choice: index }
  } else said = { answer: String(params.answer) }
  const got = await door.answer(entry, said, project)
  return ok(got.ok ? { outcome: 'sent', why: '' } : { outcome: 'declined', why: clip(got.why, LIMITS.REASON) })
}

function find(door: InboxDoor, module: string, id: string, project: number | undefined): Entry | null {
  if (project === undefined) return door.entries().find((one) => one.module === module && one.id === id && isLive(one)) ?? null
  return door.elsewhere().find((one) => one.project.id === project)?.entries.find((one) => one.module === module && one.id === id) ?? null
}

/**
 * Answer one `inbox.*` call from a module's frame. `pressed` is whether the person's press in that
 * frame was fresh when the request arrived; `told` the host's last Next for the page.
 */
export async function answerInbox(
  method: string,
  rawParams: unknown,
  pressed: boolean,
  door: InboxDoor,
  told: NextTold | null = null,
  now: number = Date.now(),
): Promise<Answer> {
  return checked(method, await answerUnchecked(method, rawParams, pressed, door, told, now))
}

/** The schema each method's answer is read with by a module. */
const RESULTS: Record<string, { safeParse(data: unknown): { success: true; data: unknown } | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } } }> = {
  'inbox.read': inboxReadResult,
  'inbox.log': inboxLogResult,
  'inbox.act': inboxActResult,
  'inbox.answer': inboxAnswerResult,
  'inbox.open': inboxOpenResult,
  'inbox.use': inboxUseResult,
  'inbox.adoption': inboxAdoptionResult,
  'inbox.adopt': inboxAdoptResult,
  'inbox.adoptWith': inboxAdoptWithResult,
  'inbox.untrack': inboxUntrackResult,
  'inbox.undo': inboxUndoResult,
  'inbox.notices': inboxNoticesResult,
  'inbox.noticeAct': inboxNoticeActResult,
  'inbox.noticeWrite': inboxNoticeWriteResult,
  'inbox.noticeReply': inboxNoticeReplyResult,
  'inbox.noticeUse': inboxNoticeUseResult,
  'inbox.adoptMany': inboxBatchResult,
  'inbox.untrackMany': inboxBatchResult,
}

/**
 * The last check before an answer goes: one the module would refuse is never sent. What is
 * repaired is repaired above; this is the guard for anything that was not, said in one line, and
 * answered as a failure naming the field rather than as a shape the module cannot read.
 */
function checked(method: string, answer: Answer): Answer {
  const schema = RESULTS[method]
  if (!answer.ok || !schema) return answer
  const got = schema.safeParse(answer.data)
  if (got.success) return answer
  const issue = got.error.issues[0]
  const where = issue?.path.length ? issue.path.join('.') : 'the answer'
  console.warn(`[inbox] ${method}: not sent — ${where}: ${issue?.message ?? 'malformed'}`)
  return { ok: false, reason: 'failed', error: `The canvas could not answer ${method} in the protocol’s shape (${where}: ${issue?.message ?? 'malformed'}).` }
}

async function answerUnchecked(
  method: string,
  rawParams: unknown,
  pressed: boolean,
  door: InboxDoor,
  told: NextTold | null,
  now: number,
): Promise<Answer> {
  const schema = (methodParams as Record<string, (typeof methodParams)[keyof typeof methodParams]>)[method]
  if (!schema || !method.startsWith('inbox.')) return { ok: false, reason: 'unknown-method', error: `${method} is not an Inbox method.` }
  const parsed = schema.safeParse(rawParams ?? {})
  if (!parsed.success) return malformed(method, parsed.error.issues[0])
  const params = parsed.data as Record<string, unknown>

  const open = door.projectId?.() ?? null
  /* The open project by its id is the open project: a page may hand back what it read before arriving there. */
  const project = typeof params.project === 'number' && params.project !== open ? params.project : undefined
  if (actNeedsPress(method, params) && !pressed) {
    const byNext =
      method === 'inbox.open' &&
      told !== null &&
      now - told.at <= INBOX_NEXT_MS &&
      told.key === foundKey({ project: project ?? open, entry: { module: String(params.module), id: String(params.id) } })
    if (!byNext) return declined(method, DOOR_SAYS.noPress)
  }
  if (project !== undefined && !door.hasProject(project)) return declined(method, DOOR_SAYS.noProject)

  switch (method) {
    case 'inbox.read':
      return ok(readOf(door))
    case 'inbox.log': {
      const got = await door.log(params.scope as InboxScope, params.offset as number, params.limit as number)
      const names = door.names()
      const result: InboxLogResult = got
        ? { rows: logRowsOf(got.rows, names, door.projectName(), door.moduleOf), more: got.more, total: whole(got.total) }
        : { rows: [], more: false, total: 0 }
      return ok(result)
    }
    case 'inbox.act': {
      const keys = params.keys as { module: string; id: string }[] | undefined
      door.act(params.do as 'seen' | 'dismiss' | 'forget' | 'seen-all', keys, params.scope as InboxScope, project)
      return ok({ outcome: 'done', changed: keys?.length ?? 0, why: '' })
    }
    case 'inbox.answer':
      return answerQuestion(door, method, params, project)
    case 'inbox.open': {
      const entry = find(door, String(params.module), String(params.id), project)
      if (!entry) return ok({ outcome: 'no-such-item', why: DOOR_SAYS.noItem })
      door.open(entry, project)
      return ok({ outcome: 'opened', why: '' })
    }
    case 'inbox.adoption':
    case 'inbox.adopt':
    case 'inbox.adoptWith':
      /* Adopting is the `/kehikko-spaces` skill's, typed in any agent conversation: these three are declined and say so. */
      return declined(method, ADOPT_BY_SKILL)
    case 'inbox.adoptMany':
    case 'inbox.untrackMany': {
      /* Protocol 2.172.0: several refs as one act, on the person's fresh press (held above, `actNeedsPress`). */
      const batches = door.batches
      if (!batches) return { ok: true, data: { outcome: 'declined', changed: 0, act: null, said: '', left: [], why: DOOR_SAYS.noBatches } }
      const refs = params.refs as string[]
      const got =
        method === 'inbox.adoptMany'
          ? await batches.adoptMany({ refs, epic: String(params.epic), parts: (params.parts as string[] | undefined) ?? [] }, project)
          : await batches.untrackMany(refs, project)
      return ok(got)
    }
    case 'inbox.untrack':
    case 'inbox.undo': {
      /* A batch act's item (protocol 2.172.0): its Undo is the batch's, named straight after the act, before the page has re-read the list. */
      if (method === 'inbox.undo' && params.module === BATCH_MODULE) {
        if (!door.batches) return declined(method, DOOR_SAYS.noBatches)
        return ok(await door.batches.undo(String(params.id), project))
      }
      /* What an agent closed or a proposal cleared (`src/shared/clearing.ts`): the host's own item, taken back by the host. */
      if (method === 'inbox.undo') {
        const entry = find(door, String(params.module), String(params.id), project)
        if (entry && isHostQuestion(entry, 'undo')) {
          /* A parent space's act: its Take back. */
          const undo = entry.module === PARENT_INBOX_MODULE ? door.parents?.takeBack : door.clearing?.undo
          if (!undo) return declined(method, DOOR_SAYS.noItem)
          return ok(await undo({ module: entry.module, id: entry.id }, project))
        }
      }
      const adopting = door.adopting
      if (!adopting) return declined(method, DOOR_SAYS.noAdopting)
      const key = { module: String(params.module), id: String(params.id) }
      if (method === 'inbox.undo') return ok(await adopting.undo(key, project))
      const entry = find(door, key.module, key.id, project)
      if (!entry || !adoptable(entry)) return declined(method, DOOR_SAYS.notAdoptable)
      return ok(await adopting.untrack(key, project))
    }
    case 'inbox.notices': {
      const board = await door.notices?.read(project)
      if (!board) return declined(method, DOOR_SAYS.noNotices)
      const names = project === undefined ? door.names() : (door.namesOf?.(project) ?? NAMELESS)
      return ok(noticesSaid(board, { at: project === undefined ? door.at() : null, names, ...(door.moduleOf ? { moduleOf: door.moduleOf } : {}) }))
    }
    case 'inbox.noticeAct':
    case 'inbox.noticeWrite':
    case 'inbox.noticeReply':
    case 'inbox.noticeUse': {
      const board = door.notices
      if (!board) return declined(method, DOOR_SAYS.noNotices)
      const { project: _named, ...said } = params
      const got =
        method === 'inbox.noticeAct' ? await board.act(said, project)
        : method === 'inbox.noticeWrite' ? await board.write(said, project)
        : method === 'inbox.noticeReply' ? await board.reply(said, project)
        : await board.use(said)
      return got.ok ? ok(got.data) : declined(method, got.why)
    }
    case 'inbox.use': {
      const module = String(params.module)
      if (!mayMuteModule(module, [...door.entries(), ...door.elsewhere().flatMap((one) => one.entries)])) return declined(method, DOOR_SAYS.muteHost)
      door.use(module, params.use === true)
      return ok({ outcome: 'done', changed: 1, why: '' })
    }
  }
  return { ok: false, reason: 'unknown-method', error: `${method} is not an Inbox method.` }
}

/** The state words, re-exported for the bar's plain list. */
export { STATE_WORDS }
