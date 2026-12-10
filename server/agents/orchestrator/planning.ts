import { LIMITS } from 'kehikot-module-protocol'

import { isOpen, type Entry } from '../../../src/shared/inbox.ts'
import type { SubSpacesAsk } from '../../../src/shared/orchestrator.ts'
import { PLANNING_WORDS, type PlanningLine } from '../../../src/shared/planning.ts'
import type { Project } from '../../projects/projects.ts'
import type { ParentStore } from './store.ts'

/**
 * Plan sub-spaces and Organize requests in hand (`src/shared/planning.ts`): from the person's press in a space's
 * header until the space's conversation has proposed a shape, the person cancels, or it fails. The same at Root and
 * at every depth, for both kinds. Nothing is held here: a request is an event of its space's row in `frame.sqlite`
 * (`parent_events`, kind `planning`), beside the host line it sent, so every page draws the same state and a reload or
 * a restarted host keeps it.
 *
 *  - **Asked** (`ask`): `Orchestration.ask` told the space's conversation in one host line (`to`, the message's id), or
 *    started one with the kehikko's agent with that line as its brief (`started`, its module). One event per space.
 *  - **Proposed** (`turnEnded`): the conversation's turn ended after it was handed the line (`shown`, its cursor) — the
 *    spaces skill proposes the shape and waits for the person's yes, so the end of that turn is the proposal. For a
 *    started one, the end of a turn of its module's conversation in the space. The event is dropped. No clock.
 *  - **Cancelled** (`cancel`): the event is dropped; the line not yet handed is taken back (`retract`), one already
 *    handed is followed by a host line saying the person cancelled — both in the message store.
 *  - **Failed**: nothing recorded when the ask itself fails; a request whose conversation is no longer open in the
 *    Inbox is dropped when it is next read (`of`).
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
  /** Where a request is recorded: an event of its space's row. */
  store: Pick<ParentStore, 'of' | 'find' | 'all' | 'events' | 'addEvent' | 'dropEvent'>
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
}

const EVENT = 'planning'

/** A request as its event keeps it. */
interface Asked {
  kind: SubSpacesAsk
  name: string
  to?: Conversation
  message?: number
  /** The module of the conversation started for it, when none was there. */
  started?: string
}

/**
 * Whether a conversation still has an open entry in a project's Inbox, its session as the host shortens it (`liveIn`).
 * Open, not live: the person having seen or put away its entry does not end the conversation.
 */
export const aliveIn = (entries: readonly Entry[], to: Conversation): boolean =>
  entries.some((entry) => isOpen(entry) && entry.module === to.module && entry.session?.slice(0, LIMITS.SHOW_ID) === to.session)

/** A space as the page names it: its path of ids, `[]` for Root. */
function spaceOf(raw: unknown): string[] | null {
  return Array.isArray(raw) && raw.every((one) => typeof one === 'string' && one.length > 0) ? (raw as string[]) : null
}

export class Plannings {
  constructor(private readonly deps: PlanningDeps) {}

  /** Every request of a project, with its space's row and its event. */
  #requests(project: number): { parent: number; space: string[]; id: number; at: number; asked: Asked }[] {
    return this.deps.store
      .all(project)
      .flatMap((row) => this.deps.store.events(row.id, EVENT).map((event) => ({ parent: row.id, space: row.space, id: event.id, at: event.at, asked: event.body as unknown as Asked })))
  }

  /** The person's Plan sub-spaces or Organize: asked as `Orchestration.ask` asks, and recorded when it went. */
  async ask(project: Project, raw: unknown, kind: unknown, kehikko: unknown): Promise<AskDone> {
    const done = await this.deps.ask(project, raw, kind, kehikko)
    if (!done.ok) return done
    const row = this.deps.store.of(project.id, done.ids)
    for (const old of this.deps.store.events(row.id, EVENT)) this.deps.store.dropEvent(row.id, old.id)
    const asked: Asked = { kind: kind as SubSpacesAsk, name: done.name, ...('to' in done ? { to: done.to, message: done.message } : { started: done.started }) }
    this.deps.store.addEvent(row.id, EVENT, { ...asked })
    this.deps.changed(project.id)
    return done
  }

  /** The requests in hand in a project, for its view. One whose conversation is no longer open has failed: dropped. */
  of(project: number): PlanningLine[] {
    return this.#requests(project).flatMap((one) => {
      if (!one.asked.to || this.deps.alive(project, one.asked.to)) return [{ space: one.space, kind: one.asked.kind, at: one.at }]
      this.deps.store.dropEvent(one.parent, one.id)
      return []
    })
  }

  /** The person's Cancel: the request taken back while unread, or its conversation told; in words. */
  cancel(project: number, raw: unknown): { ok: true; said: string } | { ok: false; why: string } {
    const space = spaceOf(raw)
    const row = space ? this.deps.store.find(project, space) : null
    const event = row ? this.deps.store.events(row.id, EVENT).at(-1) : undefined
    if (!row || !event) return { ok: false, why: PLANNING_WORDS.nothing }
    this.deps.store.dropEvent(row.id, event.id)
    this.deps.changed(project)
    const asked = event.body as unknown as Asked
    const body = PLANNING_WORDS.cancelledTold(asked.kind, asked.name)
    if (asked.to && asked.message !== undefined) {
      if (this.deps.retract(project, asked.message, asked.to)) return { ok: true, said: PLANNING_WORDS.withdrawn(asked.name) }
      const told = this.deps.say(project, asked.to, body)
      return { ok: true, said: told.ok ? PLANNING_WORDS.toldCancelled(asked.name) : PLANNING_WORDS.notToldCancelled(told.why) }
    }
    const there = this.deps.liveIn(project, row.space).filter((live) => live.module === asked.started)
    if (!there.length) return { ok: true, said: PLANNING_WORDS.notLive(asked.name) }
    const told = there.map((live) => this.deps.say(project, live, body))
    const failed = told.find((got) => !got.ok)
    return { ok: true, said: failed && !failed.ok ? PLANNING_WORDS.notToldCancelled(failed.why) : PLANNING_WORDS.toldCancelled(asked.name) }
  }

  /** A conversation's turn ended (the Inbox's `onTurnEnded`): a request it had been handed is proposed. */
  turnEnded(project: number, module: string, session: string): void {
    const ended = (to: Conversation) => to.module === module && to.session === session
    let moved = false
    for (const one of this.#requests(project)) {
      const { to, message, started } = one.asked
      const proposed = to ? ended(to) && (message === undefined || this.deps.shown(project, to, message)) : started === module && this.deps.liveIn(project, one.space).some(ended)
      if (!proposed) continue
      this.deps.store.dropEvent(one.parent, one.id)
      moved = true
    }
    if (moved) this.deps.changed(project)
  }
}
