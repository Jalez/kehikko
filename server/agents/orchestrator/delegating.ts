import { availableFallback } from '../kehikkoAgents.ts'
import { WHICH_WORDS } from '../../../src/shared/delegating.ts'
import type { Delegate, ParentRow, ParentStore } from './store.ts'

/**
 * Which conversation hands out a space's work and gets its reports (Jalez/kehikko#1175): the primary agent's, in the
 * agents of the space's own kehikko. While the primary is out of usage the secondary's does, and it goes back when the
 * primary's limit resets. Worked out on every read, so nothing has to notice a change; the space's row is moved to that
 * conversation only once it has been seen by its own place token, and until then the one before goes on. What a
 * conversation queued or watches stays its own (`ParentStore.ownQueue`, `ownWatches`): only the person moves it.
 *
 * With no primary known (none chosen, or no agent on the kehikko) the first conversation that acts keeps the space, as
 * before.
 */

export type Address = { module: string; session: string }

/** The agents of a space's kehikko: by module id. */
export interface SpaceAgents {
  kehikko: { id: number; name: string } | null
  primary: string | null
  secondary: string | null
  tertiary?: string | null
  /** Every agent there. */
  agents: readonly string[]
}

export interface SpaceRole extends SpaceAgents {
  primary: string
  /** The primary is out of usage. */
  out: boolean
  since: number
  /** The secondary, while it does the primary's work. */
  standIn: string | null
}

export interface DelegatingDeps {
  store: ParentStore
  nameOf(module: string): string
  /** The conversations attached in a space, looked at or not. */
  attached(project: number, space: readonly string[]): Address[]
  agents?(project: number, space: readonly string[]): SpaceAgents | null
  /** Since when an agent module says it is out of usage (`outOfUsage.ts`); null when it does not. */
  out?(module: string): number | null
}

export const sameChat = (a: { module: string | null; session: string | null } | null | undefined, b: Address | null | undefined): boolean =>
  !!a?.module && !!a.session && !!b && a.module === b.module && a.session === b.session

export function roleOf(role: SpaceRole, module: string): 'primary' | 'secondary' | 'tertiary' {
  return module === role.primary ? 'primary' : module === role.tertiary ? 'tertiary' : 'secondary'
}

export class Delegating {
  constructor(private readonly deps: DelegatingDeps) {}

  #out(module: string): number | null {
    return this.deps.out?.(module) ?? null
  }

  role(project: number, space: readonly string[]): SpaceRole | null {
    const at = this.deps.agents?.(project, space)
    if (!at?.primary) return null
    const since = this.#out(at.primary)
    const standIn = since !== null ? availableFallback(at, id => this.#out(id)) : null
    return { ...at, primary: at.primary, out: since !== null, since: since ?? 0, standIn }
  }

  /** The conversations of the agent that hands out the space's work, the caller counted as attached; null with no primary, or neither agent there. */
  #turn(project: number, space: readonly string[], me?: Address): { module: string; chats: Address[] } | null {
    const role = this.role(project, space)
    if (!role) return null
    const here = this.deps.attached(project, space)
    if (me && !here.some((one) => sameChat(one, me))) here.push(me)
    const order = role.standIn ? [role.standIn, role.primary] : [role.primary, role.secondary, role.tertiary]
    for (const module of order) {
      const chats = module ? here.filter((one) => one.module === module) : []
      if (module && chats.length) return { module, chats }
    }
    return null
  }

  /** The person's pick holds while that conversation is attached; else the only one. Null: the person is asked which. */
  #picked(row: ParentRow, chats: readonly Address[]): { chat: Address; known: Delegate | null } | null {
    const known = this.deps.store.delegates(row.id)
    const chosen = known.find((one) => one.chosen && chats.some((chat) => sameChat(one, chat)))
    const chat = chosen ?? (chats.length === 1 ? chats[0]! : null)
    return chat && { chat, known: known.find((one) => one.token && sameChat(one, chat)) ?? null }
  }

  /** Whether the person picked the row's conversation among several of its agent. */
  chosen(row: ParentRow): boolean {
    return this.deps.store.delegates(row.id).some((one) => one.chosen && sameChat(row, one))
  }

  /** The row, moved to the conversation whose turn it is once that is known by its own token. */
  settle(row: ParentRow, me?: Address): ParentRow {
    const turn = this.#turn(row.project, row.space, me)
    const next = turn && this.#picked(row, turn.chats)?.known
    if (!next || (sameChat(row, next) && row.token)) return row
    // A provider reconnecting with a different session does not replace the recorded parent.
    if (row.module === next.module && row.session && !sameChat(row, next)) return row
    this.deps.store.seen(row.id, next.module, next.session, next.token)
    return this.deps.store.get(row.id)!
  }

  /** The conversation that takes the work on, whether or not it was seen by its token. */
  next(row: ParentRow): Address | null {
    const turn = this.#turn(row.project, row.space)
    return turn && (this.#picked(row, turn.chats)?.chat ?? null)
  }

  /** The agent whose several conversations here leave it open which one hands out the work; null when it is clear. */
  several(row: ParentRow): { module: string; chats: Address[] } | null {
    const turn = this.#turn(row.project, row.space)
    return turn && turn.chats.length > 1 && !this.#picked(row, turn.chats) ? turn : null
  }

  /** The agents of the kehikko that could take the primary's work on: not out themselves. */
  others(role: SpaceRole): string[] {
    return role.agents.filter((one) => one !== role.primary && this.#out(one) === null)
  }

  /** Why the space's work is not this conversation's to hand out, and the way on. Names the agents, never an id. */
  refusal(project: number, space: readonly string[], name: string, me: string): string {
    const { nameOf } = this.deps
    const row = this.deps.store.find(project, space)
    const role = this.role(project, space)
    const turn = this.#turn(project, space)
    const mine = nameOf(me)
    if (row && turn?.module === me) {
      return `Nothing was done: ${name} has several ${mine} conversations, and ${this.chosen(row) ? 'the person chose another one to hand out its work. Send it to that one with send_message.' : `the person has not said which one hands out its work. Ask them to choose: “${WHICH_WORDS.open}” in ${name}’s header.`}`
    }
    if (role && turn) {
      const does = nameOf(turn.module)
      const why = role.standIn === turn.module ? `${nameOf(role.primary)}, the primary agent, is out of usage, so ${does}, the ${roleOf(role, turn.module)} agent,` : `${does}, the ${roleOf(role, turn.module)} agent,`
      return `Nothing was done: ${why} hands out ${name}’s work and gets its reports, and this is a ${mine} conversation. Ask ${does}’s conversation with send_message, or ask the person to make ${mine} the primary agent in its container’s menu.`
    }
    if (role) {
      const does = nameOf(role.primary)
      return `Nothing was done: ${does}, the primary agent, hands out ${name}’s work and has no conversation there, and this is a ${mine} conversation. Ask the person to open ${does} in ${name}, or to make ${mine} the primary agent in its container’s menu.`
    }
    const owner = row?.module ? `another ${nameOf(row.module)} conversation` : `one of several ${mine} conversations`
    return `Nothing was done: ${owner} hands out ${name}’s work. Ask the person which one should: “${WHICH_WORDS.open}” in ${name}’s header, or a primary agent for this kehikko.`
  }

  /** Why a start by a space goes to nobody now: the primary is out of usage and no secondary can take over. */
  nobody(project: number, space: readonly string[]): string | null {
    const role = this.role(project, space)
    if (!role?.out || role.standIn) return null
    const { nameOf } = this.deps
    const second = role.secondary ? `${nameOf(role.secondary)}, the secondary agent, is out of usage too` : 'no secondary agent is chosen'
    return `${nameOf(role.primary)}, the primary agent there, is out of usage, and ${second}${role.tertiary ? ` and ${nameOf(role.tertiary)}, the tertiary agent, is also out of usage` : ''}. Nothing was started. The person chooses who takes over in a container’s menu, or it can start once ${nameOf(role.primary)}’s limit resets.`
  }

  /** Which agent a start went to and why, for the conversation that asked. */
  ran(project: number, space: readonly string[], agent: string): string {
    const role = this.role(project, space)
    if (!role) return ''
    const { nameOf } = this.deps
    if (role.standIn === agent) return `${nameOf(agent)}, the ${roleOf(role, agent)} agent there, does it while ${nameOf(role.primary)} is out of usage.`
    return role.primary === agent ? `${nameOf(agent)} is the primary agent there, which does the work started in that space; the person makes another agent primary in its container’s menu.` : ''
  }
}

export const TURN_SAYS = {
  takesOver: (name: string, primary: string, rank = 'secondary') =>
    `⟦Sub-spaces · you take over⟧ ${primary}, the primary agent in ${name}, is out of usage. You are the ${rank} agent: until a higher priority agent is back, you hand out ${name}’s work to its sub-spaces and get their reports, and what you start runs with you. Read where it stands with read_orchestration. What ${primary}’s conversation queued and watches stays its own unless the person moves it. You are told when it is back.`,
  handsBack: (name: string, primary: string) => `⟦Sub-spaces · handed back⟧ ${primary}’s limit has reset: its conversation hands out ${name}’s work and gets the reports again. What you queued and watch stays yours.`,
  back: (name: string, secondary: string, rank = 'secondary') => `⟦Sub-spaces · yours again⟧ Your usage limit has reset: you hand out ${name}’s work and get its reports again. ${secondary}, the ${rank} agent, did so meanwhile. Read where it stands with read_orchestration.`,
} as const
