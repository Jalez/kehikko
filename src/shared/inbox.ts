import {
  LIMITS,
  activityQuestionSchema,
  declaredEvent,
  inSubtree,
  placeSpaceIds,
  reportedSession,
  type ActivityItem,
  type ActivityState,
  type InboxEvent,
  type SpaceNode,
  nodeAt,
} from 'kehikot-module-protocol'

import { DAY, HOUR, MINUTE } from './relativeTime.ts'
import { placeOpened, placeSplit, type Namer } from './activity.ts'
import { isHostEntry, isHostList, isReservedId, isUnverified, moduleSaid, unverifiedName } from './hostIds.ts'
import { NOTICES_MODULE } from './noticeBoard.ts'
import { spaceOfPlace, spacePathNow } from './spaces.ts'
import { TRACKER_NOTICES_BY, TRACKER_NOTICES_MODULE } from './trackerNotices.ts'

/**
 * The Inbox: the host's one record of what its modules need from a person,
 * are doing, and have told them. Pure, and importable from both halves like
 * `parts.ts` — the page draws it and the server keeps it, and the two run the
 * same functions over the same shapes, so a list posted by a page and the
 * list a person sees cannot be read two ways.
 *
 * ## One record, with a life
 *
 * Per (project, module, item id) there is ONE `Entry`. It OPENS when a module
 * first reports it, records each state it enters with the time it entered
 * (`Move`), and CLOSES when the module drops it from its list. A one-off
 * notice is an entry born closed (`noticeEntry`). "Now"
 * is the open entries; "Earlier" is the closed ones and the states an open
 * one has left.
 *
 * ## Nothing outlives the module's word for it
 *
 * Each way a module can take back what it said closes the entry, and `how`
 * says which:
 *
 *  - `listed`: its latest whole list does not have it.
 *  - `unreported`: the module's page started again (a restart, an update, a
 *    reload of either page) and did not say it again within
 *    `REREPORT_GRACE_MS`. A list is the word of the page that sent it; a new
 *    page that never sends one has said nothing, and what the old one said is
 *    not carried over as if it had (`unreportedAfter`).
 *  - `gone`: its module is no longer installed, or was taken off the project's
 *    last kehikko that had it, or its place — the kehikko or the epic it names —
 *    is no longer in the project (`retire`, `Present`).
 *
 * An item whose place does not resolve in its project when it is reported (a kehikko, an epic or a space
 * the project does not have) is held WITHOUT its place: its place is unknown, it says so, and Go to it
 * takes the person nowhere it would have to guess (`placeGone`, `goToPlace.ts`). The server logs the
 * report as missing its place.
 *
 * A module that is not running, or not answering, has taken nothing back: its
 * work can outlive its server. Its entries stay open and are marked `quiet`
 * (`server/inbox/moduleQuiet.ts`); they end when it answers again and says so,
 * when the person dismisses them, or as `gone`. An entry closed as `silent` is
 * from a host before this, which closed what a module not answering had open.
 *
 * The host's own items (`isHostEntry`, `hostIds.ts`) are closed by the host's own lists
 * and are never taken for a module that went away.
 *
 * Nothing here names a module or a vendor. The by-line is the module's own
 * name as the host knows it; what an item says is the module's claim.
 *
 * ## Seen, dismissed, forgotten — all against `entered`
 *
 *  - **Seen** is for `done` alone: the entry holds the `entered` it was seen
 *    at, so a `done` that re-enters later is unseen again. `attention` and
 *    `working` end when the module says so, never by being seen.
 *  - **Dismissed** hides an open entry from "now" without telling the module,
 *    against the `entered` it was dismissed at: it returns if its state (or
 *    its `since`) changes.
 *  - **Forget** removes a closed entry from the log.
 *
 * ## Ordering
 *
 * What needs a person: urgent first, then normal, then low; within a priority
 * the longest waiting first. Finished is newest first. See `sections`.
 */

export type Priority = 'urgent' | 'normal' | 'low'
export type Place = NonNullable<ActivityItem['place']>

/**
 * How an entry came to close, or where it came from. `offer` is an agent's offer to take the person
 * somewhere (`offerEntry`), filed by the host for the session that made it: `taken` closes it once
 * the person went there, `replaced` once the same session offered somewhere else. `host` is what the
 * host process itself wrote in one of its own lists, a one-off line of its (`how: 'notice'`) too: set
 * by its own call and nothing else, and what every trust in an entry rests on (`hostIds.ts`). A host
 * before it reads one as `activity`, and stores that when it writes.
 */
export type Origin = 'activity' | 'notice' | 'imported' | 'offer' | 'host'
export type Closing = 'listed' | 'silent' | 'unreported' | 'gone' | 'notice' | 'imported' | 'taken' | 'replaced'

/**
 * How long a module's new page has to say its list again before what the last
 * page said closes as `unreported`. Long enough for a module whose list comes
 * from its own server's feed (it connects after the greeting); a list that
 * arrives later still reopens the entries, and without news when nothing about
 * them changed.
 */
export const REREPORT_GRACE_MS = 20_000

export interface EntryEvent {
  id: string
  says: string
}

/**
 * A question an `attention` item asks the person (protocol 2.55.0, `question`), as the record
 * holds it: the whole text, its choices (none is a free answer only), the agent session the answer
 * goes to, and the message it answers when the question was one. Text throughout: drawn as text,
 * never as markup or a link.
 */
export interface EntryQuestion {
  text: string
  choices: string[]
  /** Since protocol 2.120.0 a module's question names only its own session here, or none; nothing is sent to it. */
  to?: { module: string; session: string }
  replyTo?: number
}

/** The person's answer to an entry's question from the Inbox, held against the `entered` it answered. */
export interface EntryAnswer {
  entered: number
  at: number
  text: string
  /**
   * Who answered when it was not the person, as its own message to the asking conversation, never as the person's:
   * `space`, its parent space's conversation the person let answer for them (protocol 2.128.0, `orchestrator/questions.ts`);
   * `session`, another conversation's message to it alone while it waited (#694, `messages/decisionAnswers.ts`). Absent: the person.
   */
  by?: 'space' | 'session'
  /** Who, by name: that parent space's, as the person wrote it (the project's for the root), or the sending conversation's by-line. */
  space?: string
}

export interface Entry {
  module: string
  /** What the host knew the module as when it last said anything: the by-line's word. */
  name: string
  id: string
  state: ActivityState
  label: string
  detail?: string
  place?: Place
  priority: Priority
  refs: string[]
  group?: string
  /**
   * The module's named event this item is (protocol 2.31.0; `named` because
   * an item's `event` is the bare id the module sent): its id and what
   * the module calls it, "Research complete". Only one the module's manifest
   * declares for the item's state (`declaredEvent`); anything else is dropped
   * and the item is an ordinary item of its state. Still one of the states:
   * an event names a case, it is not a kind of its own.
   */
  named?: EntryEvent
  /**
   * The question it asks the person (protocol 2.55.0), held to the module that reported it
   * (`heldQuestion`). Only on an `attention` item.
   */
  question?: EntryQuestion
  /**
   * The person answered the question from the Inbox, before questions were answered in their
   * conversation (protocol 2.120.0); kept so the row says "Answered: …" until its module withdraws it.
   * An answered entry no longer needs the person (`needsPerson`).
   */
  answered?: EntryAnswer
  /**
   * The reporting module's own conversation the entry is about (protocol 2.120.0, `reportedSession`):
   * never another module's, never on the host's own. The entries of one conversation are one row and
   * count once (`threadOf`); Go to it lands there and clears them.
   */
  session?: string
  /**
   * Where an offer takes the person beyond its `place` (protocol 2.87.0, `go`): the step, and its
   * title for the Go back mark. Only on an `offer`; its presence is what makes the item one to go to.
   */
  go?: EntryGo
  /** When it entered `state`: the module's own `since`, else when the host first held it there. */
  entered: number
  /** When it was first reported. */
  opened: number
  /** When it closed; `null` while it is open. */
  closed: number | null
  how: Closing | null
  /** The `entered` at which a `done` was seen; `null` for never. */
  seen: number | null
  /** The `entered` at which it was dismissed; `null` for never. */
  dismissed: number | null
  origin: Origin
  /**
   * When its module last reported its list for the project (protocol 2.113.0); for a tracker notice,
   * when the project's trackers were last read. Said when the record is read, never stored on the entry.
   */
  heard?: number
  /** Its module is not running or not answering now: it may be out of date, and is not closed. Said when read, as `heard` is. */
  quiet?: true
}

/** What an offer carries beyond its place: the step to walk the kehikko to, and the step's title. Text only. */
export interface EntryGo {
  step?: number
  title?: string
}

/** Whether an entry is an agent's offer to take the person somewhere: its press goes there with Go back. */
export const isOffer = (entry: Pick<Entry, 'origin'>): boolean => entry.origin === 'offer'

/** A state an entry entered, and when. The current state's is the last. */
export interface Move {
  module: string
  id: string
  state: ActivityState
  at: number
  label: string
}

export const ENTRIES_MAX = 2000

export const rowKey = (one: { module: string; id: string }): string => `${one.module}\u0000${one.id}`

export const isOpen = (entry: Entry): boolean => entry.closed === null
export const isSeen = (entry: Entry): boolean => entry.state === 'done' && entry.seen === entry.entered
export const isDismissed = (entry: Entry): boolean => entry.dismissed === entry.entered
/** Open, and not put away by the person: what still asks for them or reports on something. */
export const isLive = (entry: Entry): boolean => isOpen(entry) && !isSeen(entry) && !isDismissed(entry)

/** How long a finished thing nobody went to stays among what is going on before it leaves for Earlier on its own. */
export const FINISHED_KEPT_MS = DAY
/**
 * A finished thing, open and not seen, that finished more than `FINISHED_KEPT_MS` before `now`: it is
 * listed in Earlier as if seen. Derived on read; nothing is stored, so the module's word still holds
 * (a `done` that enters again is fresh again) and the seen state stays the person's.
 */
export const finishedLongAgo = (entry: Entry, now: number): boolean =>
  entry.state === 'done' && isLive(entry) && now - entry.entered >= FINISHED_KEPT_MS
/** What the Inbox lists among what is going on at `now`: live, and not finished long ago. */
export const isShown = (entry: Entry, now: number): boolean => isLive(entry) && !finishedLongAgo(entry, now)

/** Whether the person may put it away: anything but what is going on, and that too when its module is not running, as nothing else may end it. */
export const isDismissable = (entry: Pick<Entry, 'state' | 'quiet'>): boolean => entry.state !== 'working' || entry.quiet === true
/** How fresh each entry is, as one key: what a page compares to see that only this changed. */
export const freshness = (entries: readonly Pick<Entry, 'module' | 'id' | 'heard' | 'quiet'>[]): string =>
  JSON.stringify(entries.map((one) => [rowKey(one), one.heard ?? 0, one.quiet ?? false].join(' ')).sort())

/** Whether the person answered the question the entry asks now (not one it asked in an earlier state). */
export const isAnswered = (entry: Pick<Entry, 'answered' | 'entered'>): boolean => entry.answered?.entered === entry.entered
/**
 * Whether the entry's question can be answered from the Inbox now: open, needing the person, asked, not
 * answered — and one of the HOST's own questions (protocol 2.120.0: a module's is answered in its
 * conversation; `isHostQuestion` in `hostIds.ts` is the rule for which act answers it).
 */
export const isAskable = (entry: Entry): boolean =>
  isOpen(entry) && entry.state === 'attention' && entry.question !== undefined && !isAnswered(entry) && isHostEntry(entry)

/**
 * The conversation an entry is of, as one key — its module and its own session — or null for one that
 * is of none, and always for the host's own. Read off the record when it is read; never stored as a group.
 */
export const threadOf = (entry: Pick<Entry, 'module' | 'session' | 'origin'>): string | null =>
  entry.session && !isHostEntry(entry) ? `${entry.module}\u0000${entry.session}` : null

/** Whether an entry needs the person: live, `attention`, and not a question already answered from the Inbox. */
export const needsPerson = (entry: Entry): boolean => isLive(entry) && entry.state === 'attention' && !isAnswered(entry)

/**
 * What needs the person, one per conversation: of the entries of one `threadOf`, the first in `order`
 * stands for them all; an entry of none stands for itself. What the header counts, and what Next walks.
 */
export function oneEachConversation<T>(list: readonly T[], entryOf: (one: T) => Entry): T[] {
  const seen = new Set<string>()
  return list.filter((one) => {
    const thread = threadOf(entryOf(one))
    if (thread === null) return true
    if (seen.has(thread)) return false
    seen.add(thread)
    return true
  })
}

/** The open entries of one conversation, newest first (the one Go to it names stands for them). */
export const conversationOf = (entries: readonly Entry[], entry: Entry): Entry[] => {
  const thread = threadOf(entry)
  if (thread === null) return [entry]
  return entries.filter((one) => isLive(one) && threadOf(one) === thread).sort((a, b) => b.entered - a.entered)
}

/**
 * An item's question as the record keeps it, or none (protocol 2.55.0). Only on an `attention`
 * item. Its `to.module` is the reporting module's own: an answer goes only to a session of the
 * module that asked, unless the module relays other sessions' questions — its manifest declares
 * `messages:as-person` (`relays`). Never one of the host's ids, but in what the host wrote (`host`).
 * Anything else is dropped, and the item is kept.
 */
export function heldQuestion(item: Pick<ActivityItem, 'state' | 'question'>, module: string, relays: boolean, host = false): EntryQuestion | undefined {
  if (item.state !== 'attention' || !item.question) return undefined
  const read = activityQuestionSchema.safeParse(item.question)
  if (!read.success) return undefined
  const { text, choices, to, replyTo } = read.data
  /*
   * Protocol 2.120.0: a module's question is text, answered in its conversation. Its choices, its
   * `replyTo` and a `to` naming anybody's but its own session are dropped (a relay's too: `relays` no
   * longer redirects anything); the text is kept. Only the host's own keep what they said.
   */
  if (!host) {
    void relays
    /* One addressed to the host's ids is nobody's to keep, as it always was. */
    if (isReservedId(to.module)) return undefined
    const own = to.module === module
    return { text, choices: [], ...(own ? { to: { module, session: to.session } } : {}) }
  }
  return {
    text,
    choices: choices ? [...choices] : [],
    to: { module: to.module, session: to.session },
    ...(replyTo !== undefined ? { replyTo } : {}),
  }
}

const sameQuestion = (a: EntryQuestion | undefined, b: EntryQuestion | undefined): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/**
 * What the person answered, read off a press: one of the question's choices (`choice`, its
 * index), or words of their own (`answer`, at most `LIMITS.MESSAGE_BODY`, not empty). Refused,
 * with why, for anything else.
 */
export function answerFor(entry: Entry, said: { answer?: unknown; choice?: unknown }): { ok: true; text: string } | { ok: false; why: string } {
  if (!isOpen(entry) || entry.state !== 'attention' || !entry.question) return { ok: false, why: 'This no longer asks a question you can answer here.' }
  if (isAnswered(entry)) return { ok: false, why: 'That question was answered already.' }
  if (said.choice !== undefined) {
    const at = said.choice
    const choice = typeof at === 'number' && Number.isInteger(at) ? entry.question.choices[at] : undefined
    if (choice === undefined) return { ok: false, why: 'That is not one of the question’s choices.' }
    if (said.answer !== undefined && said.answer !== choice) return { ok: false, why: 'The answer is not the choice pressed.' }
    return { ok: true, text: choice }
  }
  const text = typeof said.answer === 'string' ? said.answer.trim() : ''
  if (!text) return { ok: false, why: 'Write an answer first.' }
  if (text.length > LIMITS.MESSAGE_BODY) return { ok: false, why: `An answer is at most ${LIMITS.MESSAGE_BODY} characters.` }
  return { ok: true, text }
}

/** The row's words once the person — or a parent space's conversation they let answer for them, or another conversation — answered. */
export const answeredWords = (answer: Pick<EntryAnswer, 'text' | 'by' | 'space'>): string =>
  answer.by === 'space' ? `Answered by ${answer.space ? `${answer.space}’s conversation` : 'the space above’s conversation'}: ${answer.text}`
  : answer.by === 'session' ? `An answer from ${answer.space || 'another conversation'} was sent to it: ${answer.text}` : `Answered: ${answer.text}`

/** What a row or a toast draws of an entry's question: the whole text, its choices, and the answer once given. Null for none. */
export function askedOf(entry: Entry): { text: string; choices: string[]; answered: string | null } | null {
  if (!isOpen(entry) || entry.state !== 'attention' || !entry.question) return null
  return {
    text: entry.question.text,
    choices: entry.question.choices,
    answered: entry.answered && isAnswered(entry) ? answeredWords(entry.answered) : null,
  }
}

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, normal: 1, low: 2 }

/* ---- the life of an entry ---- */

export interface ListOptions {
  now: number
  /** How an entry that is no longer listed closes. `unreported` is a module whose new page did not say it again; `gone` one taken off the project. */
  how?: 'listed' | 'unreported' | 'gone'
  /**
   * Whether a place is no longer in the project: an item naming one is held without its place (its place is
   * unknown, `unplaced`), and an open entry naming one closes as `gone`.
   */
  gone?(place: Place | undefined): boolean
  /** When this page loaded: the first sight of a module is told only what is newer than that. */
  loadedAt?: number
  /** The `entered` of the last line told for (module, id, state) before the store held it. */
  told?(module: string, id: string, state: ActivityState): number | undefined
  /** The events the module's manifest declares (protocol 2.31.0): what an item's `event` is held to. */
  events?: readonly InboxEvent[]
  /**
   * The module relays other sessions' questions (its manifest declares `messages:as-person`): a
   * question may name another module's session (`heldQuestion`). Absent: only its own.
   */
  relays?: boolean
  /** The host process itself says this list: its entries are the host's (`Inbox.report` alone sets it). */
  host?: boolean
}

export interface Applied {
  /** Entries to write: new, changed, or closed. */
  puts: Entry[]
  /** States entered, to append to the timeline. */
  moves: Move[]
  /** Entries that entered attention or done and are news — what a notice line is made of. */
  news: Entry[]
  /** The ids of the items whose place did not resolve, held without it (`gone`). */
  unplaced: string[]
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((one, i) => one === b[i])
const samePlace = (a: Place | undefined, b: Place | undefined): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Protocol 2.120.0: the module's own conversation an item is about, never another's, never on the host's own. */
function ownSession(item: ActivityItem, module: string, host: boolean): string | undefined {
  const said = host ? null : reportedSession(item, module)
  return said && said.length <= LIMITS.SHOW_ID ? said : undefined
}

const withSession = (session: string | undefined): { session?: string } => (session ? { session } : {})

/** An answer stays with the question it answered, by its words: one held before 2.120.0 with choices is the same question held now without them. */
function keptAnswer(was: Entry | undefined, question: EntryQuestion | undefined): EntryAnswer | undefined {
  return was?.answered && question !== undefined && was.question?.text === question.text ? was.answered : undefined
}

/** Whose an entry is as it is written now: a row of the host's that somebody else writes is no longer the host's, and the other way. */
const writtenBy = (was: Entry | undefined, host = false): Origin => (host ? 'host' : was && was.origin !== 'host' ? was.origin : 'activity')

/**
 * What a module's item that names no space says of its place (#561): it did not say one, or said one its
 * project does not have. Go to it takes the person nowhere for it (`planGo`).
 */
export const PLACE_UNKNOWN = 'place unknown'

/** An item with its place taken off: what is held of one whose place does not resolve. */
function withoutPlace(item: ActivityItem): ActivityItem {
  const { place: _place, ...rest } = item
  return rest
}

/**
 * One module's whole list, applied to what the store holds for that module.
 *
 * `have` is every entry of the module in the project, closed ones too (an id
 * that comes back reopens its record). Replace, never merge: an open entry that
 * is not in `items` closes.
 */
export function applyList(
  have: readonly Entry[],
  module: string,
  name: string,
  items: readonly ActivityItem[],
  options: ListOptions,
): Applied {
  const { now } = options
  /* An agent's offer is the host's, filed for a session of the module: never the module's list to close or
     overwrite. An item of the list with an offer's id is the module's word against the host's, and left out. */
  const offers = new Set(have.filter(isOffer).map((one) => one.id))
  if (offers.size) have = have.filter((one) => !isOffer(one))
  const byId = new Map(have.map((one) => [one.id, one]))
  const baseline = have.length === 0
  const loadedAt = options.loadedAt ?? 0
  const out: Applied = { puts: [], moves: [], news: [], unplaced: [] }
  const listed = new Set<string>()

  const gone = options.gone
  for (const listedItem of items) {
    if (offers.has(listedItem.id)) continue
    /* A place the project does not have is no place to go: the item is held, its place unknown. */
    const lost = listedItem.place !== undefined && gone?.(listedItem.place) === true
    if (lost) out.unplaced.push(listedItem.id)
    const item: ActivityItem = lost ? withoutPlace(listedItem) : listedItem
    listed.add(item.id)
    const was = byId.get(item.id)
    const entered = item.since ?? (was && was.state === item.state ? was.entered : now)
    const event = declaredEvent(options.events, item)
    const question = heldQuestion(item, module, options.relays ?? false, options.host ?? false)
    const session = ownSession(item, module, options.host ?? false)
    const origin = writtenBy(was, options.host)
    /* An answer stays with the question it answered: a new question is asked afresh. */
    const answered = keptAnswer(was, question)
    const next: Entry = {
      module,
      name,
      id: item.id,
      state: item.state,
      label: item.label,
      ...(item.detail ? { detail: item.detail } : {}),
      ...(item.place ? { place: item.place } : {}),
      priority: item.priority ?? 'normal',
      refs: item.refs ? [...item.refs] : [],
      ...(item.group ? { group: item.group } : {}),
      ...(event ? { named: { id: event.id, says: event.says } } : {}),
      ...(question ? { question } : {}),
      ...(answered ? { answered } : {}),
      ...withSession(session),
      entered,
      opened: was?.opened ?? now,
      closed: null,
      how: null,
      seen: was?.seen ?? null,
      dismissed: was?.dismissed ?? null,
      origin,
    }
    const moved = !was || was.state !== next.state || was.entered !== next.entered
    const changed =
      moved ||
      was.closed !== null ||
      was.origin !== next.origin ||
      was.name !== next.name ||
      was.label !== next.label ||
      was.detail !== next.detail ||
      was.priority !== next.priority ||
      was.group !== next.group ||
      was.named?.id !== next.named?.id ||
      was.named?.says !== next.named?.says ||
      !sameQuestion(was.question, next.question) ||
      was.answered !== next.answered ||
      was.session !== next.session ||
      !sameList(was.refs, next.refs) ||
      !samePlace(was.place, next.place)
    if (!changed) continue
    out.puts.push(next)
    if (!moved) continue
    out.moves.push({ module, id: next.id, state: next.state, at: entered, label: next.label })
    if (next.state === 'working') continue
    const last = options.told?.(module, next.id, next.state)
    if (last !== undefined && entered <= last) continue
    /* The first list a module ever sends this project is a baseline: only what
       says it is newer than this page is news. A new id of a module the store
       already knows is news whenever it arrived. */
    if (!was && baseline && (item.since === undefined || item.since < loadedAt)) continue
    out.news.push(next)
  }

  for (const entry of have) {
    if (entry.closed !== null || listed.has(entry.id)) continue
    out.puts.push({ ...entry, closed: now, how: gone?.(entry.place) ? 'gone' : (options.how ?? 'listed') })
  }
  return out
}

/**
 * What is still in the project, for `retire`. A field that is `null` is not
 * known (a registry that could not be read, a project with no epics folder)
 * and retires nothing.
 */
export interface Present {
  /** The ids of the modules installed on this machine. */
  modules: ReadonlySet<string> | null
  /** The keys of the project's kehikot. */
  kehikot: ReadonlySet<string> | null
  /** The slugs of the project's epics. */
  epics: ReadonlySet<string> | null
  /** The ids of the modules with a container on one of the project's kehikot. */
  placed?: ReadonlySet<string> | null
  /** The project's tree of spaces; absent or empty is not known, and checks no space. */
  tree?: readonly SpaceNode[] | null
}

/**
 * Whether a place names a kehikko or a space the project does not have: its kehikko, its epic, or — with the
 * project's tree — the space it names at any depth (`spaceOfPlace`, read where the space is now; a part it only
 * picked there is not its place). A place naming neither is never gone.
 */
export function placeGone(place: Place | undefined, present: Pick<Present, 'kehikot' | 'epics' | 'tree'>): boolean {
  if (!place) return false
  if (place.kehikko !== undefined && present.kehikot !== null && present.kehikot.size > 0 && !present.kehikot.has(place.kehikko)) return true
  const tree = present.tree
  /* With the tree read, the tree alone says what is gone (a space moved to the top has no epic file); else the files. */
  if (!tree || !tree.length) return place.epic !== undefined && place.epic !== '' && present.epics !== null && !present.epics.has(place.epic)
  /* A space said by its path is that space, where it is now (`spacePathNow`, as Go to it reads it). */
  if (place.space?.length) return spacePathNow(place.space, place, tree) === null
  if (place.epic) {
    const path = spaceOfPlace(place, tree)
    if (path === null || nodeAt(tree, path) === null) return true
  }
  return false
}

/**
 * The open entries whose module or place is gone, closed as `gone`: a module
 * that was uninstalled, a kehikko that was removed, an epic that was deleted.
 * Nothing will ever report them again, so nothing would ever close them. The
 * host's own items are judged by their place only; so is a row from before
 * `origin` was stored in exactly one of the host's lists, which no module
 * writes: the host's next list says what becomes of it.
 */
export function retire(entries: readonly Entry[], present: Present, now: number): Entry[] {
  const out: Entry[] = []
  for (const entry of entries) {
    if (entry.closed !== null) continue
    const moduleGone = present.modules !== null && !isHostList(entry.module) && !present.modules.has(entry.module)
    if (!moduleGone && !placeGone(entry.place, present)) continue
    out.push({ ...entry, closed: now, how: 'gone' })
  }
  return out
}

/**
 * The modules whose new page has had its grace and said nothing since it was
 * greeted: what they had open closes as `unreported`. `greeted` is when each
 * module's page last answered a greeting, `heard` when it last sent a list.
 */
export function unreportedAfter(
  greeted: ReadonlyMap<string, number>,
  heard: ReadonlyMap<string, number>,
  now: number,
  grace = REREPORT_GRACE_MS,
): string[] {
  const out: string[] = []
  for (const [module, at] of greeted) {
    /* No page is a module under one of the host's ids, so none closes anything there. */
    if (isReservedId(module)) continue
    if (now - at < grace) continue
    if ((heard.get(module) ?? -Infinity) >= at) continue
    out.push(module)
  }
  return out.sort()
}

/** What one `events.emit` line of `kehikot.notifications@1` says, after the protocol parsed it. */
export interface NoticeLine {
  epic: string
  message: string
  level: string
  refs?: readonly string[]
  place?: Place
}

const LABEL_MAX = 120
const DETAIL_MAX = 400

/**
 * A legacy notice as an entry born closed, attributed to the module that sent
 * it. `kehikko` is the key of the kehikko it happened on, when the host knew.
 * level attention -> attention, done -> done, anything else -> done at normal.
 */
export function noticeEntry(
  module: string,
  name: string,
  line: NoticeLine,
  id: string,
  now: number,
  kehikko?: string,
): { entry: Entry; move: Move } {
  const clean = line.message.replace(/\s+/g, ' ').trim()
  /* The host's own line for an item, and an
     agent module's before it: 'Finished: \u201clabel\u201d \u2014 place'. The label is
     what the line is about; the rest is the place, which the entry carries. */
  const told = /^(Finished|Waiting for you): \u201c(.+?)\u201d(?: \u2014 .*)?$/.exec(clean)
  const state: ActivityState = told
    ? told[1] === 'Finished'
      ? 'done'
      : 'attention'
    : line.level === 'attention'
      ? 'attention'
      : 'done'
  const said = told ? told[2]! : clean
  const label = said.length > LABEL_MAX ? `${said.slice(0, LABEL_MAX - 1)}\u2026` : said
  const place: Place = {
    epic: line.place?.epic ?? line.epic,
    ...(line.place?.parts?.length ? { parts: [...line.place.parts] } : {}),
    ...(line.place?.kehikko !== undefined || kehikko !== undefined
      ? { kehikko: (line.place?.kehikko ?? kehikko) as string }
      : {}),
  }
  const entry: Entry = {
    module,
    name,
    id,
    state,
    label,
    ...(said.length > LABEL_MAX ? { detail: said.slice(0, DETAIL_MAX) } : {}),
    place,
    priority: 'normal',
    refs: [...(line.refs ?? [])].slice(0, 16),
    entered: now,
    opened: now,
    closed: now,
    how: 'notice',
    seen: null,
    dismissed: null,
    origin: 'notice',
  }
  return { entry, move: { module, id, state, at: now, label } }
}

/** The id an agent session's offer is filed under: one per session, so a new offer replaces its last. */
export const offerId = (session: string): string => `offer:${session}`.slice(0, LIMITS.ACTIVITY_ID)

/**
 * An agent's offer to take the person somewhere, as an open entry of the module that runs the
 * session (its registered name is the by-line). A thing said, at normal priority — not one that
 * needs the person. `place` is where it goes as the agent named it (what is left out stays where the
 * person is when they take it), `go` the step. Every string is text; `label` is clipped to the limit.
 */
export function offerEntry(
  module: string,
  name: string,
  session: string,
  label: string,
  place: Place | undefined,
  go: EntryGo,
  now: number,
): { entry: Entry; move: Move } {
  const clean = label.replace(/\s+/g, ' ').trim()
  const said = clean.length > LIMITS.ACTIVITY_LABEL ? `${clean.slice(0, LIMITS.ACTIVITY_LABEL - 1)}\u2026` : clean
  const id = offerId(session)
  const entry: Entry = {
    module,
    name,
    id,
    state: 'done',
    label: said,
    ...(clean.length > LIMITS.ACTIVITY_LABEL ? { detail: clean.slice(0, LIMITS.ACTIVITY_DETAIL) } : {}),
    ...(place ? { place } : {}),
    priority: 'normal',
    refs: [],
    go: { ...(go.step !== undefined ? { step: go.step } : {}), ...(go.title ? { title: go.title.slice(0, LIMITS.TITLE) } : {}) },
    entered: now,
    opened: now,
    closed: null,
    how: null,
    seen: null,
    dismissed: null,
    origin: 'offer',
  }
  return { entry, move: { module, id, state: 'done', at: now, label: said } }
}

/* ---- where an entry belongs, and scope ---- */

export type Here = 'here' | 'elsewhere' | 'unknown'

/**
 * Where the person (or a conversation) stands, for "here": a space by its ids, `[]` for Root (the whole project),
 * null when the host does not know.
 */
export interface HereAt {
  space: readonly string[] | null
  /** The kehikko open, for the notice board only (a notice may be said to one kehikko); the Inbox's here never reads it. */
  kehikko?: string | null
}

/**
 * Whether an entry is here: in the space stood in or any space under it, at any depth (protocol 2.137.0,
 * `inSubtree`). Root holds everything. An entry's space is its `space`, else the one its epic and parts make
 * (`placeSpaceIds`). A kehikko is an arrangement, not a place, so it decides nothing.
 *
 *  - It names a space (or an epic): here when that is in the subtree, elsewhere when not.
 *  - It names none (a project-wide thing, or only a kehikko), or the host does not know where the person
 *    stands: `unknown`. A scope never says an unknown is not here.
 */
export function hereness(place: Place | undefined, at: HereAt): Here {
  const ids = place && (place.space?.length || place.epic !== undefined) ? placeSpaceIds(place) : null
  if (ids === null || ids.length === 0 || at.space === null) return 'unknown'
  return inSubtree(at.space, ids) ? 'here' : 'elsewhere'
}

export type Scope = 'here' | 'everywhere'

/**
 * The scope the panel opens in. The default is `everywhere`: what is going on in
 * other kehikot, parts and epics is what the Inbox is for, and "This kehikko"
 * is one press away. Only a person who narrowed it is remembered (`here`, per
 * project, in their browser); anything else stored is read as the default.
 */
export function scopeFrom(stored: string | null | undefined): Scope {
  return stored === 'here' ? 'here' : 'everywhere'
}

/** Whether a scope shows an entry. `here` shows what is here and what cannot be told apart. */
export function inScope(place: Place | undefined, scope: Scope, at: HereAt): boolean {
  return scope === 'everywhere' || hereness(place, at) !== 'elsewhere'
}

/* ---- ordering, sections, folding ---- */

/**
 * Urgent first, then what its module stands by now, then the longest waiting: 0 for two that press
 * alike. A quiet entry still presses, and after the live ones of its own priority only: it may be out
 * of date, but an urgent thing left by a module that is not running is not less urgent than a normal one.
 */
const pressing = (a: Entry, b: Entry): number =>
  PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || Number(a.quiet ?? false) - Number(b.quiet ?? false) || a.entered - b.entered

const byKey = (a: Entry, b: Entry): number => a.module.localeCompare(b.module) || a.id.localeCompare(b.id)

/** Urgent first, then the quiet after the rest, then the longest waiting. */
export function byPressing(a: Entry, b: Entry): number {
  return pressing(a, b) || byKey(a, b)
}

const newestFirst = (a: Entry, b: Entry): number =>
  b.entered - a.entered || a.module.localeCompare(b.module) || a.id.localeCompare(b.id)

export interface Sections {
  needs: Entry[]
  working: Entry[]
  finished: Entry[]
  /** Open `done` the person has seen, or that finished long ago (`finishedLongAgo`): still reported, no longer news. Shown among the earlier. */
  seen: Entry[]
}

/** The sections of a project's open entries; given `now`, what finished more than a day before it is among the seen. */
export function sections(entries: readonly Entry[], now?: number): Sections {
  const open = entries.filter((one) => isOpen(one) && !isDismissed(one))
  const old = (one: Entry): boolean => now !== undefined && finishedLongAgo(one, now)
  return {
    needs: open.filter((one) => one.state === 'attention').sort(byPressing),
    working: open.filter((one) => one.state === 'working').sort(byPressing),
    finished: open.filter((one) => one.state === 'done' && !isSeen(one) && !old(one)).sort(newestFirst),
    seen: open.filter((one) => isSeen(one) || old(one)).sort(newestFirst),
  }
}

/** A row of the panel: one entry, or several of one module's `group` folded. */
export interface FoldedRow {
  /** The most pressing member (the first). */
  head: Entry
  members: Entry[]
  key: string
}

/** Entries with one module and one `group` folded into one row, in the order of their first member; the host's own never with one it did not write. */
export function fold(list: readonly Entry[]): FoldedRow[] {
  const rows: FoldedRow[] = []
  const at = new Map<string, FoldedRow>()
  for (const entry of list) {
    if (entry.group === undefined) {
      rows.push({ head: entry, members: [entry], key: rowKey(entry) })
      continue
    }
    const key = `${entry.module}\u0001${entry.group}\u0001${entry.state}${isUnverified(entry) ? '\u0001unverified' : ''}`
    const there = at.get(key)
    if (there) {
      there.members.push(entry)
      continue
    }
    const row: FoldedRow = { head: entry, members: [entry], key: `group:${key}` }
    at.set(key, row)
    rows.push(row)
  }
  return rows.map((row) => (row.members.length === 1 ? { ...row, key: rowKey(row.head) } : row))
}

/* ---- what does not say which of its module's things it is ---- */

/**
 * The words that name a kind of thing and no thing: a label made only of these and of its module's own
 * name tells one row from no other. Never a module's or a vendor's name: that is the entry's own.
 */
const KIND_WORDS = new Set(
  'new untitled unnamed unknown background session sessions conversation conversations chat chats agent agents task tasks job jobs run runs thread threads terminal'.split(' '),
)
const wordsIn = (text: string): string[] => text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * Whether an entry identifies nothing: it names no place, and its label is only its module's generic words.
 * Never one the host wrote, nor one under the host's ids that it did not: neither is folded with
 * anything, so no act on a row reaches the other (`withNameless`).
 */
export function isNameless(entry: Pick<Entry, 'module' | 'name' | 'label' | 'place' | 'question' | 'named' | 'origin'>): boolean {
  if (isHostEntry(entry) || isUnverified(entry) || isOffer(entry) || entry.question || entry.named) return false
  const place = entry.place
  if (place && (place.epic || place.kehikko || place.parts?.length)) return false
  const own = new Set(wordsIn(entry.name))
  const said = wordsIn(entry.label)
  return said.every((word) => own.has(word) || KIND_WORDS.has(word))
}

const namelessKey = (entry: Pick<Entry, 'module' | 'state'>): string => `${entry.module}\u0000${entry.state}`

/**
 * One project's entries with the nameless ones (`isNameless`) of one module in one state folded into
 * ONE, in the first one's position: the first's id, what it says and how many, and the project's
 * folder where that is known. The record is not changed; `withNameless` finds what a row stands for.
 * The same list back when there are none.
 */
export function foldNameless(entries: readonly Entry[], folder: string | null): readonly Entry[] {
  const counts = new Map<string, number>()
  for (const one of entries) if (isLive(one) && isNameless(one)) counts.set(namelessKey(one), (counts.get(namelessKey(one)) ?? 0) + 1)
  if (!counts.size) return entries
  const shown = new Set<string>()
  return entries.flatMap((one) => {
    if (!isLive(one) || !isNameless(one)) return [one]
    const key = namelessKey(one)
    if (shown.has(key)) return []
    shown.add(key)
    const count = counts.get(key)!
    const label = `${count > 1 ? `${count} × ` : ''}${one.label}${folder ? `, in ${folder}` : ''}`
    return [{ ...one, label: label.length > LIMITS.ACTIVITY_LABEL ? `${label.slice(0, LIMITS.ACTIVITY_LABEL - 1)}…` : label }]
  })
}

/** The keys of an act with every entry a folded nameless row stands for (`foldNameless`): what is done to the row is done to all of them. */
export function withNameless(entries: readonly Entry[], keys: readonly { module: string; id: string }[]): { module: string; id: string }[] {
  const named = new Set(keys.map(rowKey))
  const folds = new Set(entries.filter((one) => named.has(rowKey(one)) && isLive(one) && isNameless(one)).map(namelessKey))
  if (!folds.size) return keys.map(({ module, id }) => ({ module, id }))
  const more = entries.filter((one) => !named.has(rowKey(one)) && isLive(one) && isNameless(one) && folds.has(namelessKey(one)))
  return [...keys, ...more].map(({ module, id }) => ({ module, id }))
}

/** A folder's own name, for a row: the last part of its path. */
export const folderName = (path: string | null | undefined): string | null => path?.replace(/\/+$/, '').split('/').at(-1) || null

/* ---- the number on the bar, and Next ---- */

export interface Tally {
  /** Attention items here (scope `here` means here and unknown). */
  needHere: number
  needElsewhere: number
  working: number
  finished: number
  /** Entries whose kehikko cannot be told. */
  unknown: number
}

export function tally(entries: readonly Entry[], at: HereAt): Tally {
  const out: Tally = { needHere: 0, needElsewhere: 0, working: 0, finished: 0, unknown: 0 }
  /* One conversation's questions count once (protocol 2.120.0); one answered from the Inbox before it, not at all. */
  const counted = new Set<string>()
  for (const entry of entries) {
    if (!isLive(entry)) continue
    if (entry.state === 'attention') {
      if (!needsPerson(entry)) continue
      const thread = threadOf(entry)
      if (thread !== null) {
        if (counted.has(thread)) continue
        counted.add(thread)
      }
    }
    const place = hereness(entry.place, at)
    if (place === 'unknown') out.unknown += 1
    if (entry.state === 'attention') {
      if (place === 'elsewhere') out.needElsewhere += 1
      else out.needHere += 1
    } else if (entry.state === 'working') out.working += 1
    else out.finished += 1
  }
  return out
}

/** What needs a person, in the order Next goes through it: urgent, longest waiting, the rest by age. */
export function needing(entries: readonly Entry[]): Entry[] {
  return oneEachConversation(entries.filter(needsPerson).sort(byPressing), (one) => one)
}

/** An entry and the project whose record holds it: the same module and id may be in two. */
export interface Found {
  project: number | null
  entry: Entry
}

/** An entry across projects, as one key. */
export const foundKey = (one: { project: number | null; entry: { module: string; id: string } }): string => `${one.project ?? ''}\u0000${rowKey(one.entry)}`

/** One project's entries, as Next goes through them. */
export interface ProjectEntries {
  project: number | null
  entries: readonly Entry[]
}

/**
 * What Next last went to, and the walk it was part of: `key` is its `foundKey`, `to` its project,
 * `from` the project open when it was pressed, and `first` the project whose items came first where
 * two pressed alike. Going to another project's item opens that project; `first` stays, so the order
 * walked is the same order before and after (`walkFirst`).
 */
export interface LastNext {
  key: string
  first: number | null
  from: number | null
  to: number | null
}

/**
 * Whose items come first where two press alike: the open project's, except while a walk with Next is
 * what opened it. Reordered on arrival, two items pressing alike in two projects would each put the
 * other next, and Next would go between them and reach nothing after them.
 */
export const walkFirst = (last: LastNext | null, open: number | null): number | null =>
  last && (open === last.first || open === last.from || open === last.to) ? last.first : open

/** What needs a person in every project, in the order Next goes through it: `needing`'s, `first`'s own first where two press alike. */
export function needingAcross(projects: readonly ProjectEntries[], first: number | null): Found[] {
  return projects
    .flatMap(({ project, entries }) => needing(entries).map((entry): Found => ({ project, entry })))
    .sort(
      (a, b) =>
        pressing(a.entry, b.entry) ||
        Number(a.project !== first) - Number(b.project !== first) ||
        byKey(a.entry, b.entry) ||
        (a.project ?? 0) - (b.project ?? 0),
    )
}

/**
 * What Next goes to, in any project: the one after `last` (a `foundKey`) in the order of what needs a
 * person (wrapping), or the first when `last` is gone or null. `null` when nothing needs anybody.
 */
export function nextOf(projects: readonly ProjectEntries[], last: string | null, first: number | null = null): Found | null {
  const list = needingAcross(projects, first)
  if (!list.length) return null
  const at = last === null ? -1 : list.findIndex((one) => foundKey(one) === last)
  return list[(at + 1) % list.length]!
}

/* ---- words ---- */

export const STATE_WORDS: Record<ActivityState, string> = {
  attention: 'needs you',
  working: 'working',
  done: 'finished',
}


/** "just now", "3 min ago", "2 h ago", "yesterday", "5 d ago". */
export function ageWords(now: number, at: number): string {
  const ms = Math.max(0, now - at)
  if (ms < MINUTE) return 'just now'
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} min ago`
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h ago`
  if (ms < 2 * DAY) return 'yesterday'
  return `${Math.floor(ms / DAY)} d ago`
}

/** What a quiet entry says of itself, in words; null for any other. */
export function quietWords(entry: Pick<Entry, 'heard' | 'quiet'>, now: number): string | null {
  if (!entry.quiet) return null
  return `its module is not running${entry.heard !== undefined ? `, last heard ${ageWords(now, entry.heard)}` : ''}: may be out of date`
}

/**
 * The by-line, which comes BEFORE the claim and is the host's word for who said it. The tracker
 * notices are nobody speaking — what a tracker shows, read by the host — so they are by-lined with
 * their name alone ("Tracker"), never "… says". What stands under one of the host's ids and the host
 * did not write is by nobody's name (`isUnverified`), and a module named as the app by its id too
 * (`moduleSaid`).
 */
export const byLine = (entry: Pick<Entry, 'name' | 'module' | 'origin'>): string =>
  isHostEntry(entry) && entry.module === TRACKER_NOTICES_MODULE
    ? TRACKER_NOTICES_BY
    : isHostEntry(entry) && entry.module === NOTICES_MODULE
      ? entry.name || entry.module
      : `${byName(entry)} says`

/** Who says an entry, alone: the module's registered name, or the tracker notices'. No words added. */
export const byName = (entry: Pick<Entry, 'name' | 'module' | 'origin'>, registered?: string | null): string =>
  isUnverified(entry)
    ? unverifiedName(entry)
    : isHostEntry(entry) && entry.module === TRACKER_NOTICES_MODULE
      ? TRACKER_NOTICES_BY
      : isHostEntry(entry)
        ? registered || entry.name || entry.module
        : moduleSaid(entry.module, registered || entry.name)

/**
 * An entry about the project as a whole: it names no kehikko and no epic (a tracker notice of a ref
 * no epic names, a question about which epic a conversation is for). In "This kehikko" these are
 * grouped under "This project" — they belong there, it is not a fault.
 */
export const aboutProject = (entry: Pick<Entry, 'place'>): boolean => entry.place?.kehikko === undefined && entry.place?.epic === undefined

/** The heading of the project-level group, and the place a row of it says when it says none. */
export const PROJECT_GROUP = 'This project'

/** The place in words for a row: parts · kehikko first, then the epic. */
export function placeLines(entry: Pick<Entry, 'place'>, names: Namer, project: string | null = null): { here: string; epic: string } {
  return placeSplit(entry.place, names, project)
}

/** One closing of an entry, in the words of its last state. */
export function closedWords(entry: Pick<Entry, 'state' | 'how' | 'origin'>): string {
  if (entry.origin === 'notice' || entry.origin === 'imported' || entry.how === 'notice') {
    return entry.state === 'attention' ? 'needed you' : 'finished'
  }
  if (entry.how === 'silent') return `stopped answering, was ${STATE_WORDS[entry.state]}`
  if (entry.how === 'unreported') return `not said again after the module restarted, was ${STATE_WORDS[entry.state]}`
  if (entry.how === 'gone') return `its module or place is gone, was ${STATE_WORDS[entry.state]}`
  if (entry.how === 'taken') return 'offer taken: you went there'
  if (entry.how === 'replaced') return 'offer replaced by a newer one'
  if (entry.origin === 'offer') return 'offer withdrawn'
  if (entry.state === 'attention') return 'no longer needs you'
  if (entry.state === 'done') return 'finished'
  return 'stopped'
}

/** A finished thing in Earlier: seen by the person, or left there on its own a day after it finished. */
export const finishedWords = (row: Pick<LogRow, 'aged'>): string => (row.aged ? 'finished, left the list after a day unseen' : 'finished, seen')

/** A past state, in words. */
export const wasWords = (state: ActivityState): string =>
  state === 'attention' ? 'was waiting for you' : state === 'done' ? 'had finished' : 'was working'

/* ---- the log ---- */

/** One row of Earlier: a closed entry, a state an open entry left, or a done that was seen. */
export interface LogRow {
  /** Unique within the log. */
  key: string
  /** `cleared`: open, and put away by an agent (`src/shared/clearing.ts`); `act` and `by` say how and who. */
  kind: 'closed' | 'past' | 'seen' | 'cleared'
  /** A `seen` row the person never went to: it finished long ago and left the list on its own (`finishedLongAgo`). */
  aged?: true
  act?: string
  by?: string
  module: string
  name: string
  id: string
  state: ActivityState
  label: string
  detail?: string
  place?: Place
  priority: Priority
  refs: string[]
  /** When it happened: the close, the time the state was left, or when the done entered. */
  at: number
  how: Closing | null
  origin: Origin
}

/**
 * Earlier, from every entry and move of a project, newest first.
 *
 * A closed entry is ONE row (its last state, when it closed); the states it
 * passed through are not repeated. An open entry contributes a row for each
 * state it has left, and a `done` that was seen contributes one for itself — as does, given `now`, one
 * that finished long ago (`finishedLongAgo`).
 */
export function logRows(
  entries: readonly Entry[],
  moves: readonly Move[],
  /** What an agent put away and is still away (`Inbox.clearedActs`): one `cleared` row each, saying who. */
  cleared: ReadonlyMap<string, { act: string; at: number; by: string }> = new Map(),
  now?: number,
): LogRow[] {
  const movesOf = new Map<string, Move[]>()
  for (const move of moves) {
    const key = rowKey(move)
    const list = movesOf.get(key)
    if (list) list.push(move)
    else movesOf.set(key, [move])
  }
  const rows: LogRow[] = []
  for (const entry of entries) {
    const base = {
      module: entry.module,
      name: entry.name,
      id: entry.id,
      priority: entry.priority,
      refs: entry.refs,
      ...(entry.place ? { place: entry.place } : {}),
      how: entry.how,
      origin: entry.origin,
    }
    if (entry.closed !== null) {
      rows.push({
        ...base,
        key: `c:${rowKey(entry)}`,
        kind: 'closed',
        state: entry.state,
        label: entry.label,
        ...(entry.detail ? { detail: entry.detail } : {}),
        at: entry.closed,
      })
      continue
    }
    if (isDismissed(entry)) {
      const act = cleared.get(rowKey(entry))
      if (act) {
        rows.push({
          ...base,
          key: `x:${rowKey(entry)}`,
          kind: 'cleared',
          state: entry.state,
          label: entry.label,
          ...(entry.detail ? { detail: entry.detail } : {}),
          at: act.at,
          act: act.act,
          by: act.by,
        })
      }
      continue
    }
    const own =(movesOf.get(rowKey(entry)) ?? []).sort((a, b) => a.at - b.at)
    /* Every state but the one it is in now, each ending where the next began. */
    for (let i = 0; i < own.length - 1; i += 1) {
      const move = own[i]!
      if (move.state === own[i + 1]!.state) continue
      rows.push({
        ...base,
        key: `p:${rowKey(entry)}:${i}`,
        kind: 'past',
        state: move.state,
        label: move.label,
        at: own[i + 1]!.at,
      })
    }
    const aged = now !== undefined && finishedLongAgo(entry, now)
    if (isSeen(entry) || aged) {
      rows.push({
        ...base,
        key: `s:${rowKey(entry)}`,
        kind: 'seen',
        ...(aged ? { aged: true as const } : {}),
        state: 'done',
        label: entry.label,
        ...(entry.detail ? { detail: entry.detail } : {}),
        at: entry.entered,
      })
    }
  }
  return rows.sort((a, b) => b.at - a.at || a.key.localeCompare(b.key))
}

/** Whether a place is open on screen: a notice line for it is not told. Re-exported for the page. */
export { placeOpened }
