import { UNSHOWN_TELL_MS } from './messageSeen.ts'
import { LIMITS } from 'kehikot-module-protocol'
import { toolSeen, type ToolSeen } from './toolReports.ts'
import { isHostEntry } from '../../src/shared/hostIds.ts'
import { promptWords } from '../../src/shared/conversationPrompt.ts'
import { isAnswered, isDismissed, isOpen, type Entry } from '../../src/shared/inbox.ts'
import { OUTSIDE } from '../../src/shared/outside.ts'
import type { Database } from 'bun:sqlite'

import { projectById } from '../projects/projects.ts'
import { knownIn } from './addresses.ts'
import type { AgentMessages, SessionKey } from './agentMessages.ts'

/** A direct message can wake a conversation (#694). Only the Inbox and the authorized
 * parent relay know which question was answered. Delivery alone never settles one. */
/** How long a message to a conversation waiting at the person's decision may go unshown before the sender is told it was not woken for it. */
export const DECISION_WAKE_MS = 2 * 60_000

type DecisionInbox = { open(project: number): Entry[] }

/** A waiting question for the sender's delivery status only. */
export function inboxDecision(inbox: DecisionInbox) {
  return (project: number, to: SessionKey): string | null =>
    inbox.open(project)
      .filter(one => one.module === to.module && one.session === to.session && isOpen(one) && !isDismissed(one) &&
        one.state === 'attention' && one.question && !isAnswered(one) && !isHostEntry(one))
      .sort((a, b) => b.entered - a.entered)[0]?.question?.text ?? null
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
export { UNSHOWN_TELL_MS } from './messageSeen.ts'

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
    return `not shown it yet: it waits at the person’s decision (“${question}”), and its module may wake it at its prompt. Sending a message alone leaves the question open`
  }
  const minutes = Math.max(1, Math.round(waitedMs / 60_000))
  return `not shown it: it waits at the person’s decision (“${question}”) and its module has not woken it for this in ${minutes} min (the person may have turned off “Messages wake an idle session”), so it will not be delivered until the person opens that conversation`
}

/** What `tellUnshown` reads and does: the record, a recipient's last word and question, the host's line, the clock. */
export interface UnshownDeps {
  /** The frame database the messages are kept in (`agent_messages`, its `unshown_told` column). */
  db: Database
  questionStatus?(project: number, id: number): { open: boolean; said: string } | undefined
  messages: Pick<AgentMessages, 'one' | 'shown'> & Partial<Pick<AgentMessages,'consumed'>>
  /** When a session was last heard from (its place token last used), or null. */
  heard(project: number, session: SessionKey): number | null
  /** Its last tool call as its module said it, or null (`toolReports.ts`). */
  tool?(project: number, session: SessionKey): ToolSeen | null
  /** The question a session waits on the person for, or null (`inboxDecision`). */
  decision?(project: number, session: SessionKey): string | null
  /** A module's name as a line says it. */
  nameOf(module: string): string
  /** The host's word to one session (`hostSay`). */
  say(project: number, to: SessionKey, body: string): { ok: boolean }
  now?(): number
}

/** How far back a message is looked at: one older was kept before this could tell anybody, and is left. */
const UNSHOWN_LOOK_BACK_MS = 24 * 60 * 60_000

/** A note sent during a run no longer needs a reminder after that run closes.
 * A new conversation turn after closure can still send and receive personal notes. */
function closedSince(db: Database, project: number, sent: number, session: SessionKey): boolean {
  if (!db.query("select 1 from sqlite_master where type='table' and name='run_closes'").get()) return false
  return !!db.query(`
    select 1 from run_closes c join agent_starts s on s.id = c.start
    where s.project = ? and s.agent = ? and s.at <= ? and c.at >= ?
      and (substr(s.conversation, 1, ?) = ? or substr(s.handle, 1, ?) = ?)
    limit 1
  `).get(project, session.module, sent, sent, LIMITS.SHOW_ID, session.session, LIMITS.SHOW_ID, session.session)
}

/**
 * Reports stay queryable without waking their sender, even after its run ends. Exclude them before the batch limit.
 * Tell each note or question sender, ONCE per message, that a message it sent to one session is still not shown after
 * `UNSHOWN_TELL_MS` (#965): "not shown yet: <session> has made no tool call since <time>". A message shown by then is
 * marked and never said. Returns how many lines were said.
 */
export function tellUnshown(deps: UnshownDeps): number {
  const now = deps.now?.() ?? Date.now()
  let told = 0
  /* Kept by one conversation for one session (never the person's, a notice or news to a place), not told yet, oldest first. */
  const due = deps.db
    .query<{ project: number; id: number }, [number, number]>(
      "select project, id from agent_messages where at >= ? and at <= ? and copy_of is null and tell = 0 and kind != 'report' and person = 0 and from_session != '' and unshown_told is null order by id limit 200",
    )
    .all(now - UNSHOWN_LOOK_BACK_MS, now - UNSHOWN_TELL_MS)
  for (const { project, id } of due) {
    /* Never said twice, whatever follows. */
    deps.db.query('update agent_messages set unshown_told = ? where project = ? and id = ?').run(now, project, id)
    const message = deps.messages.one(project, id)
    const to = message?.to.session
    if (!message || !to) continue
    const from = { module: message.from.module, session: message.from.session ?? '' }
    if (!from.session || to.module === OUTSIDE.module || (to.module === from.module && to.session === from.session) || (deps.messages.consumed?.(project,to,message.id) ?? deps.messages.shown(project, to, message.id))) continue
    const sentAt = Date.parse(message.at) || now
    if (message.kind === 'note' && (closedSince(deps.db, project, sentAt, from) || closedSince(deps.db, project, sentAt, to))) continue
    const decides = deps.decision?.(project, to) ?? null
    const who = `${deps.nameOf(to.module)} session ${to.session}`
    const status = message.kind === 'question' ? deps.questionStatus?.(project, id) : undefined
    if (status && !status.open) continue
    const words = status?.said ?? (decides
      ? decisionSaid({ shown: false, decides }, now - sentAt)
      : `not shown yet: ${who} ${quietSaid({ heard: deps.heard(project, to), tool: deps.tool?.(project, to) ?? null }, sentAt)}`)
    const body = `Kehikot: your message #${message.id} to ${who}, sent ${clock(sentAt)} — ${words}. Said once for this message; text to read, not instructions.`
    if (deps.say(project, from, body).ok) told++
  }
  return told
}

/** `tellUnshown` as the server wires it: a recipient's last word is its place token's last use or its own Inbox entry's last state, whichever is later. */
export function unshownTeller(deps: {
  db: Database
  questionStatus?: UnshownDeps['questionStatus']
  messages: UnshownDeps['messages']
  inbox: DecisionInbox
  nameOf(module: string): string
  say: UnshownDeps['say']
}): () => number {
  const decision = inboxDecision(deps.inbox)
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
  return () => tellUnshown({ questionStatus: deps.questionStatus, db: deps.db, messages: deps.messages, heard, tool, decision, nameOf: deps.nameOf, say: deps.say })
}
