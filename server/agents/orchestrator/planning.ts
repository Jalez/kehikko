import { LIMITS } from 'kehikot-module-protocol'

import { isOpen, type Entry } from '../../../src/shared/inbox.ts'
import type { SubSpacesAsk } from '../../../src/shared/orchestrator.ts'
import { PLANNING_WORDS, type PlanningLine } from '../../../src/shared/planning.ts'
import type { Project } from '../../projects/projects.ts'

/**
 * Plan sub-spaces and Organize requests in hand (`src/shared/planning.ts`): from the person's press in a space's
 * header until the space's conversation has proposed a shape, the person cancels, or it fails. The same at Root and
 * at every depth, for both kinds. Held here, on the server, so every page draws the same state and a reload keeps it;
 * in memory, because it lasts as long as one turn of one conversation (a host restart forgets it, and the control is
 * Plan sub-spaces again).
 *
 *  - **Asked** (`ask`): `Orchestration.ask` told the space's conversation in one host line (`to`, the message's id), or
 *    started one with the kehikko's agent with that line as its brief (`started`, its module). Kept by the space.
 *  - **Proposed** (`turnEnded`): the conversation's turn ended after it was handed the line — the spaces skill proposes
 *    the shape and waits for the person's yes, so the end of that turn is the proposal. For a started one, the end of a
 *    turn of its module's conversation in the space (it is the one started for this). No clock.
 *  - **Cancelled** (`cancel`): the line not yet handed is taken back (`retract`); one already handed is followed by a
 *    host line saying the person cancelled. A started conversation was handed its brief when it started: it is told.
 *  - **Failed**: nothing kept when the ask itself fails; a request whose conversation is no longer open in the Inbox
 *    is dropped when it is next read (`of`).
 *
 * Every change is said to every page (`changed`), which reads the parents' view again.
 */

export interface Conversation {
  module: string
  session: string
}

/** What `Orchestration.ask` came to: whom it went to, or why it did not go. */
export type AskDone =
  | ({ ok: true; said: string; ids: string[]; name: string } & ({ to: Conversation; message: number } | { started: string }))
  | { ok: false; why: string }

export interface PlanningDeps {
  ask(project: Project, raw: unknown, kind: unknown, kehikko: unknown): Promise<AskDone>
  /** Take back a host line the session has not been handed (`retractUnshown`): whether it was. */
  retract(project: number, id: number, to: Conversation): boolean
  /** Whether the session was handed that message already (`AgentMessages.shown`). */
  shown(project: number, to: Conversation, id: number): boolean
  /** The host's word to one session (`hostSay`). */
  say(project: number, to: Conversation, body: string): { ok: true; id: number } | { ok: false; why: string }
  /** The live conversations placed in a space (`Orchestration.liveIn`). */
  liveIn(project: number, space: readonly string[]): Conversation[]
  /** Whether the conversation still has an open entry in the project's Inbox. */
  alive(project: number, to: Conversation): boolean
  /** Something of a project's parents changed: every page reads it again. */
  changed(project: number): void
  now?(): number
}

interface Request {
  project: number
  line: PlanningLine
  name: string
  to: Conversation | null
  message: number | null
  /** The module of the conversation started for it, when none was there. */
  started: string | null
}

/**
 * Whether a conversation still has an open entry in a project's Inbox, its session as the host shortens it (`liveIn`).
 * Open, not live: the person having seen or put away its entry does not end the conversation.
 */
export const aliveIn = (entries: readonly Entry[], to: Conversation): boolean =>
  entries.some((entry) => isOpen(entry) && entry.module === to.module && entry.session?.slice(0, LIMITS.SHOW_ID) === to.session)

const keyOf = (project: number, space: readonly string[]): string => `${project}\n${space.join('/')}`
const sameConversation = (a: Conversation, b: Conversation): boolean => a.module === b.module && a.session === b.session

/** A space as the page names it: its path of ids, `[]` for Root. */
function spaceOf(raw: unknown): string[] | null {
  return Array.isArray(raw) && raw.every((one) => typeof one === 'string' && one.length > 0) ? (raw as string[]) : null
}

export class Plannings {
  readonly #held = new Map<string, Request>()

  constructor(private readonly deps: PlanningDeps) {}

  /** The person's Plan sub-spaces or Organize: asked as `Orchestration.ask` asks, and kept in hand when it went. */
  async ask(project: Project, raw: unknown, kind: unknown, kehikko: unknown): Promise<AskDone> {
    const done = await this.deps.ask(project, raw, kind, kehikko)
    if (!done.ok) return done
    const line: PlanningLine = { space: [...done.ids], kind: kind as SubSpacesAsk, at: (this.deps.now ?? Date.now)() }
    const to = 'to' in done ? done.to : null
    this.#held.set(keyOf(project.id, done.ids), { project: project.id, line, name: done.name, to, message: 'to' in done ? done.message : null, started: 'started' in done ? done.started : null })
    this.deps.changed(project.id)
    return done
  }

  /** The requests in hand in a project, for its view. One whose conversation is no longer open has failed: dropped. */
  of(project: number): PlanningLine[] {
    const out: PlanningLine[] = []
    for (const [key, one] of this.#held) {
      if (one.project !== project) continue
      if (one.to && !this.deps.alive(project, one.to)) this.#held.delete(key)
      else out.push({ ...one.line, space: [...one.line.space] })
    }
    return out
  }

  /** The person's Cancel: the request taken back while unread, or its conversation told; in words. */
  cancel(project: number, raw: unknown): { ok: true; said: string } | { ok: false; why: string } {
    const space = spaceOf(raw)
    const key = space ? keyOf(project, space) : null
    const one = key ? this.#held.get(key) : undefined
    if (!key || !one) return { ok: false, why: PLANNING_WORDS.nothing }
    this.#held.delete(key)
    this.deps.changed(project)
    const body = PLANNING_WORDS.cancelledTold(one.line.kind, one.name)
    if (one.to && one.message !== null) {
      if (this.deps.retract(project, one.message, one.to)) return { ok: true, said: PLANNING_WORDS.withdrawn(one.name) }
      const told = this.deps.say(project, one.to, body)
      return { ok: true, said: told.ok ? PLANNING_WORDS.toldCancelled(one.name) : PLANNING_WORDS.notToldCancelled(told.why) }
    }
    const there = this.deps.liveIn(project, one.line.space).filter((live) => live.module === one.started)
    if (!there.length) return { ok: true, said: PLANNING_WORDS.notLive(one.name) }
    const told = there.map((live) => this.deps.say(project, live, body))
    const failed = told.find((got) => !got.ok)
    return { ok: true, said: failed && !failed.ok ? PLANNING_WORDS.notToldCancelled(failed.why) : PLANNING_WORDS.toldCancelled(one.name) }
  }

  /** A conversation's turn ended (the Inbox's `onTurnEnded`): a request it had been handed is proposed. */
  turnEnded(project: number, module: string, session: string): void {
    const ended = { module, session }
    let moved = false
    for (const [key, one] of this.#held) {
      if (one.project !== project) continue
      const proposed = one.to
        ? sameConversation(one.to, ended) && (one.message === null || this.deps.shown(project, one.to, one.message))
        : one.started === module && this.deps.liveIn(project, one.line.space).some((live) => sameConversation(live, ended))
      if (!proposed) continue
      this.#held.delete(key)
      moved = true
    }
    if (moved) this.deps.changed(project)
  }
}
