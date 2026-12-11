import { isHostEntry } from '../../src/shared/hostIds.ts'
import { isAnswered, isOpen, type Entry } from '../../src/shared/inbox.ts'
import { OUTSIDE } from '../../src/shared/outside.ts'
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

/** One recipient as `read_messages` and `send_message` say it: shown yet, and the question it waits on the person for, if any. */
export interface DecisionReach {
  shown: boolean
  decides?: string | null
}

/**
 * The words for a recipient waiting at the person's decision that was not shown the message yet, or null for any other
 * recipient. `waitedMs`: how long since the message was sent.
 */
export function decisionSaid(one: DecisionReach, waitedMs: number): string | null {
  if (one.shown || !one.decides) return null
  const question = one.decides.length > 80 ? `${one.decides.slice(0, 79)}…` : one.decides
  if (waitedMs < DECISION_WAKE_MS) {
    return `not shown it yet: it waits at the person’s decision (“${question}”), so this is its answer — the person’s Inbox says so, and its module wakes it with it at its prompt`
  }
  const minutes = Math.max(1, Math.round(waitedMs / 60_000))
  return `not shown it: it waits at the person’s decision (“${question}”) and its module has not woken it for this in ${minutes} min (the person may have turned off “Messages wake an idle session”), so it will not be delivered until the person opens that conversation; the person’s Inbox says an answer was sent to it`
}
