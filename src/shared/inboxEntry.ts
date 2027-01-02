import type { TrackerTarget } from './trackerDecision.ts'
import type { ActivityItem, ActivityState } from 'kehikot-module-protocol'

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
export type DecisionClosing = 'answered' | 'cancelled' | 'superseded'
export type Closing = DecisionClosing | 'tracker-resolved' | 'listed' | 'silent' | 'unreported' | 'gone' | 'notice' | 'imported' | 'taken' | 'replaced'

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
  /** Legacy text-only questions may lack a destination. */
  to?: { module: string; session: string }
  replyTo?: number
  trackerTargets?: TrackerTarget[]
}

/** The person's answer to an entry's question from the Inbox, held against the `entered` it answered. */
export interface EntryAnswer {
  entered: number
  at: number
  text: string
  /**
   * Who answered when it was not the person, as its own message to the asking conversation, never as the person's:
   * `space`, its parent space's conversation the person let answer for them (protocol 2.128.0, `orchestrator/questions.ts`);
   * `session`, a historical answer inferred by an older host (#694). Absent: the person.
   */
  by?: 'space' | 'session'
  /** Who, by name: that parent space's, as the person wrote it (the project's for the root), or the sending conversation's by-line. */
  space?: string
}

export interface HostFields {
  action?: 'review' | 'external'
  delivery?: 'pending' | 'delivered'
}

export interface Entry extends HostFields {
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
   * count once (`threadOf`); Go to it leaves independent decisions open.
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
  /** Read only, verified by the host for the project of this snapshot. */
  writeTo?: { module: string; session: string }
}

/** What an offer carries beyond its place: the step to walk the kehikko to, and the step's title. Text only. */
export interface EntryGo {
  step?: number
  title?: string
}
