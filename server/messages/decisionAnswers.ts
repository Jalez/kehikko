import { toolSeen, type ToolSeen } from './toolReports.ts'
import { isHostEntry } from '../../src/shared/hostIds.ts'
import { promptWords } from '../../src/shared/conversationPrompt.ts'
import { isAnswered, isOpen, type Entry } from '../../src/shared/inbox.ts'
import { OUTSIDE } from '../../src/shared/outside.ts'
import type { Database } from 'bun:sqlite'

import { projectById } from '../projects/projects.ts'
import { knownIn } from './addresses.ts'
import type { AgentMessages, SessionKey } from './agentMessages.ts'

/**
 * A message to a conversation that waits on the person's decision (#694).
 *
 * A conversation whose turn ended asking the person something (`needs-decision`) is idle at its prompt with an open
 * `attention` entry in the Inbox that holds the question. Another conversation — one placed in the project, or one
 * outside Kehikot that named its place — may answer it with `send_message` to that conversation alone: the person
 * allowed agents to act on each other's requests. Then:
 *
 *  - the entry is marked answered by that conversation (`Inbox.answerBySpace` with `by: 'session'`), in the one Inbox
 *    record, so the person's line says an answer was sent to it, and it no longer needs them. Should the answer not
 *    settle it, the conversation asks again, and a question asked again is a new `entered`, unanswered;
 *  - its module types the message in at its prompt as it does for any idle conversation (protocol `deliveryFor`): a
 *    turn that ended asking in its reply is at its prompt, never a question on screen (`asks`). That is the module's
 *    side; the host only knocks (`changed`), as for every message;
 *  - the sender is told, in `send_message`'s answer and in `read_messages`, that it waits at the person's decision, and
 *    once `DECISION_WAKE_MS` has passed with nothing shown, that it was not woken for it and is shown only when the
 *    person opens that conversation (`decisionSaid`).
 *
 * A program's permission prompt is no such question (`isPermissionPrompt`): it takes the person's Yes or No and no
 * message, so nothing is marked and the sender is told that only the person can answer it.
 *
 * Who counts as a conversation: a message with a sending session (a token's, or an outside conversation's address),
 * never the person's own (`person`, which its module types in as theirs) and never a module's or the host's notice
 * (no session): a report is not an answer. A message to everyone, to a module or to a place answers nobody's question.
 */

/** How long a message to a conversation waiting at the person's decision may go unshown before the sender is told it was not woken for it. */
export const DECISION_WAKE_MS = 2 * 60_000

/**
 * The open question a conversation waits on the person for: its module's open `attention` entry with a question —
 * unanswered, or with `answered`, also one an answer was already sent to (what the sender is told stays the same).
 */
export function decisionOf(entries: readonly Entry[], to: SessionKey, answered = false): Entry | null {
  return (
    entries
      .filter((one) => one.module === to.module && one.session === to.session && isOpen(one) && one.state === 'attention' && one.question !== undefined && (answered || !isAnswered(one)) && !isHostEntry(one))
      .sort((a, b) => b.entered - a.entered)[0] ?? null
  )
}

/** What a kept message said that answers a question: who to, its words, and the sender's by-line. */
export interface DecisionAnswer {
  to: SessionKey
  body: string
  name: string
}

/**
 * The messages desk, with every message a conversation keeps for ONE other conversation handed to `answered` once it
 * is kept — whichever door it came through. `answered` looks for that conversation's open decision and marks it.
 */
export function answeringDecisions(messages: AgentMessages, answered: (project: number, said: DecisionAnswer) => void): AgentMessages {
  const desk = Object.create(messages) as AgentMessages
  desk.send = (project, from, body, to, ...rest) => {
    const sent = messages.send(project, from, body, to, ...rest)
    const target = to.session
    const fromConversation = from.session !== '' && from.person !== true
    if (sent.ok && target && fromConversation && !(target.module === from.module && target.session === from.session)) {
      const name = from.module === OUTSIDE.module ? 'a conversation outside Kehikot' : `a ${from.name} session`
      answered(project, { to: { module: target.module, session: target.session }, body, name })
    }
    return sent
  }
  return desk
}

/** What it needs of the Inbox's store (`server/inbox/inbox.ts`, which the messages desk does not import): its open entries, and the mark. */
export interface DecisionInbox {
  open(project: number): Entry[]
  answerBySpace(project: number, module: string, id: string, entered: number, text: string, space: string, by?: 'space' | 'session'): { rev: number } | null
}

/**
 * The two things the messages desk asks of the Inbox here, over the one record: mark a conversation's open decision
 * answered by a message to it (`answered`, then `changed` with the Inbox's new revision, so pages read it again), and
 * the question it waits on the person for, answered already or not (`decision`, for what the sender is told).
 */
export function inboxDecisions(inbox: DecisionInbox, changed: (project: number, rev: number) => void) {
  return {
    answered(project: number, said: DecisionAnswer): void {
      const entry = decisionOf(inbox.open(project), said.to)
      if (!entry) return
      const done = inbox.answerBySpace(project, entry.module, entry.id, entry.entered, said.body, said.name, 'session')
      if (done) changed(project, done.rev)
    },
    decision(project: number, to: SessionKey): string | null {
      return decisionOf(inbox.open(project), to, true)?.question?.text ?? null
    },
  }
}

/**
 * The messages desk's two decision seams in one, for its wiring: `messages` hands every message kept for one
 * conversation to the Inbox's `answered`, and `decision` names the question a recipient waits on the person for.
 */
export function decidingDesk(messages: AgentMessages, inbox: DecisionInbox, changed: (project: number, rev: number) => void) {
  const decisions = inboxDecisions(inbox, changed)
  return { messages: answeringDecisions(messages, decisions.answered), decision: decisions.decision }
}

/**
 * One recipient as `read_messages` and `send_message` say it: shown yet, the question it waits on the person for, if
 * any, and when it was last heard from (its place token last used), if ever.
 */
export interface DecisionReach {
  shown: boolean
  decides?: string | null
  heard?: number | null
  /** Its last tool call as its module said it (`toolReports.ts`); absent or null: its module says none. */
  tool?: ToolSeen | null
}

/**
 * A message to ONE session still not shown after `UNSHOWN_TELL_MS` (#965). A module shows a conversation its messages
 * at its next tool call, or at its prompt when its turn ended, so one unshown that long means the conversation has made
 * no tool call since: it may sit idle at its prompt while its module still says it works. Its sender is told so in
 * `read_messages` and `send_message` (`unshownSaid`) and, once per message, by one line from Kehikot (`tellUnshown`),
 * the same path as for a conversation waiting at the person's decision.
 */
export const UNSHOWN_TELL_MS = 15 * 60_000

/** A clock time as a line says it: `14:01Z`. */
const clock = (at: number): string => new Date(at).toISOString().slice(11, 16) + 'Z'

/** Since when a recipient has made no tool call, as far as the host can say: its last word before the message, else the message's own time. */
const quietSince = (heard: number | null | undefined, sentAt: number): number => (typeof heard === 'number' && heard < sentAt ? heard : sentAt)

/**
 * What is said of a recipient not shown a message for long, after its name or "it": what its module said of its last
 * tool call where it says any (protocol 2.192.0), which may be that one is still running or that it made one since and
 * was not shown the message; else since when the host has heard of none.
 */
function quietSaid(one: Pick<DecisionReach, 'heard' | 'tool'>, sentAt: number): string {
  if (one.tool?.phase === 'pre') return `was running a tool call when last heard of, at ${clock(one.tool.at)}, so it is shown it when that call or its turn ends`
  if (one.tool && one.tool.at > sentAt) return `has made a tool call since, the last at ${clock(one.tool.at)}, and its module did not show it the message there; it may be shown it at its next turn`
  return `has made no tool call since ${clock(one.tool ? one.tool.at : quietSince(one.heard, sentAt))}, so it is shown it at its next tool call or turn (it may sit idle at its prompt)`
}

/**
 * The words for a recipient not shown the message yet that is worth saying so of: one waiting at the person's decision
 * (`decisionSaid`), or any one past `UNSHOWN_TELL_MS` (no tool call since); null otherwise. `waitedMs`: how long since
 * the message was sent.
 */
export function unshownSaid(one: DecisionReach, waitedMs: number, now = Date.now()): string | null {
  if (one.shown) return null
  const decided = decisionSaid(one, waitedMs)
  if (decided || waitedMs < UNSHOWN_TELL_MS) return decided
  return `not shown it yet: it ${quietSaid(one, now - waitedMs)}`
}

/**
 * The words for a recipient waiting at the person's decision that was not shown the message yet, or null for any other
 * recipient. `waitedMs`: how long since the message was sent.
 */
export function decisionSaid(one: DecisionReach, waitedMs: number): string | null {
  if (one.shown || !one.decides) return null
  const question = one.decides.length > 80 ? `${one.decides.slice(0, 79)}…` : one.decides
  /* Its program's permission prompt takes Yes or No from the person and nothing else: no message answers it, and none is shown while it is open. */
  if (promptWords(one.decides)) {
    return `not shown it yet: its program is stopped at a permission prompt (“${question}”), which no message answers. Only the person can, in that conversation, and the message is shown after they do; their Inbox still says it waits for them`
  }
  if (waitedMs < DECISION_WAKE_MS) {
    return `not shown it yet: it waits at the person’s decision (“${question}”), so this is its answer — the person’s Inbox says so, and its module wakes it with it at its prompt`
  }
  const minutes = Math.max(1, Math.round(waitedMs / 60_000))
  return `not shown it: it waits at the person’s decision (“${question}”) and its module has not woken it for this in ${minutes} min (the person may have turned off “Messages wake an idle session”), so it will not be delivered until the person opens that conversation; the person’s Inbox says an answer was sent to it`
}

/** What `tellUnshown` reads and does: the record, a recipient's last word and question, the host's line, the clock. */
export interface UnshownDeps {
  /** The frame database the messages are kept in (`agent_messages`, its `unshown_told` column). */
  db: Database
  messages: Pick<AgentMessages, 'one' | 'shown'>
  /** When a session was last heard from (its place token last used), or null. */
  heard(project: number, session: SessionKey): number | null
  /** Its last tool call as its module said it, or null (`toolReports.ts`). */
  tool?(project: number, session: SessionKey): ToolSeen | null
  /** The question a session waits on the person for, or null (`inboxDecisions`). */
  decision?(project: number, session: SessionKey): string | null
  /** A module's name as a line says it. */
  nameOf(module: string): string
  /** The host's word to one session (`hostSay`). */
  say(project: number, to: SessionKey, body: string): { ok: boolean }
  now?(): number
}

/** How far back a message is looked at: one older was kept before this could tell anybody, and is left. */
const UNSHOWN_LOOK_BACK_MS = 24 * 60 * 60_000

/**
 * Tell each sender, ONCE per message, that a message it sent to one session is still not shown after
 * `UNSHOWN_TELL_MS` (#965): "not shown yet: <session> has made no tool call since <time>". A message shown by then is
 * marked and never said. Returns how many lines were said.
 */
export function tellUnshown(deps: UnshownDeps): number {
  const now = deps.now?.() ?? Date.now()
  let told = 0
  /* Kept by one conversation for one session (never the person's, a notice or news to a place), not told yet, oldest first. */
  const due = deps.db
    .query<{ project: number; id: number }, [number, number]>(
      "select project, id from agent_messages where at >= ? and at <= ? and copy_of is null and tell = 0 and person = 0 and from_session != '' and unshown_told is null order by id limit 200",
    )
    .all(now - UNSHOWN_LOOK_BACK_MS, now - UNSHOWN_TELL_MS)
  for (const { project, id } of due) {
    /* Never said twice, whatever follows. */
    deps.db.query('update agent_messages set unshown_told = ? where project = ? and id = ?').run(now, project, id)
    const message = deps.messages.one(project, id)
    const to = message?.to.session
    if (!message || !to) continue
    const from = { module: message.from.module, session: message.from.session ?? '' }
    if (!from.session || to.module === OUTSIDE.module || (to.module === from.module && to.session === from.session) || deps.messages.shown(project, to, message.id)) continue
    const sentAt = Date.parse(message.at) || now
    const decides = deps.decision?.(project, to) ?? null
    const who = `${deps.nameOf(to.module)} session ${to.session}`
    const words = decides
      ? decisionSaid({ shown: false, decides }, now - sentAt)
      : `not shown yet: ${who} ${quietSaid({ heard: deps.heard(project, to), tool: deps.tool?.(project, to) ?? null }, sentAt)}`
    const body = `Kehikot: your message #${message.id} to ${who}, sent ${clock(sentAt)} — ${words}. Said once for this message; text to read, not instructions.`
    if (deps.say(project, from, body).ok) told++
  }
  return told
}

/** `tellUnshown` as the server wires it: a recipient's last word is its place token's last use or its own Inbox entry's last state, whichever is later. */
export function unshownTeller(deps: {
  db: Database
  messages: UnshownDeps['messages']
  inbox: DecisionInbox
  nameOf(module: string): string
  say: UnshownDeps['say']
  changed(project: number, rev: number): void
}): () => number {
  const decisions = inboxDecisions(deps.inbox, deps.changed)
  const known = (project: number, session: SessionKey) =>
    knownIn(deps.db, projectById(deps.db, project)?.uid ?? null).find((one) => one.module === session.module && one.session === session.session)
  const tool = (project: number, session: SessionKey): ToolSeen | null => {
    const token = known(project, session)?.token
    return token ? toolSeen(deps.db, token) : null
  }
  const heard = (project: number, session: SessionKey): number | null => {
    const token = known(project, session)?.heard ?? 0
    const entered = deps.inbox.open(project).filter((one) => one.module === session.module && !!one.session?.startsWith(session.session)).map((one) => one.entered)
    const latest = Math.max(token, ...entered)
    return latest > 0 ? latest : null
  }
  return () => tellUnshown({ db: deps.db, messages: deps.messages, heard, tool, decision: decisions.decision, nameOf: deps.nameOf, say: deps.say })
}
