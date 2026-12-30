/**
 * What a space's header asks about who hands out its work (`src/canvas/WhoHandsOut.tsx`), as the host works it out
 * (`delegateAsks` in `server/agents/orchestrator/delegateAsks.ts`): in the words the person knows, primary and secondary
 * agent, and conversations by their titles.
 */

import { WHO_ASKS } from './spaces.ts'

type Address = { module: string; session: string }

/** A conversation as the person knows it. */
export interface DelegateChat extends Address {
  /** Its agent's name. */
  agent: string
  title: string
  /** When it last did something. */
  at: number | null
}

/** What waits with one conversation and would go along with a press. */
export interface Waiting {
  from: Address | null
  /** Its agent's name; null when the conversation is not known. */
  agent: string | null
  queued: { id: number; title: string }[]
  watches: { id: string; about: string }[]
}

export interface DelegateAsks {
  /** Several conversations of the agent whose turn it is: which one? */
  which?: { agent: string; role: 'primary' | 'secondary' | 'tertiary'; chats: DelegateChat[]; owner: Address | null; waiting: Waiting }
  /** Work that waits with a conversation that does not hand out the space's work now. */
  left?: { to: DelegateChat; waiting: Waiting; returns: boolean }
  /** The primary is out of usage and nobody takes over: who? */
  takeOver?: { out: string; kehikko: { id: number; name: string }; agents: { module: string; name: string }[] }
}

const some = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

/** "2 waiting tasks and 1 watch", or null for nothing. */
export function waitingSaid(waiting: Pick<Waiting, 'queued' | 'watches'>): string | null {
  const said = [waiting.queued.length ? some(waiting.queued.length, 'waiting task') : null, waiting.watches.length ? `${waiting.watches.length} ${waiting.watches.length === 1 ? 'watch' : 'watches'}` : null].filter(Boolean)
  return said.length ? said.join(' and ') : null
}

export const waits = (waiting: Pick<Waiting, 'queued' | 'watches'>): number => waiting.queued.length + waiting.watches.length

export const WHICH_WORDS = {
  open: WHO_ASKS,
  which: (space: string, n: number, agent: string) => `${space} has ${n} ${agent} conversations. Which one hands out its work and gets the reports?`,
  role: (agent: string, role: 'primary' | 'secondary' | 'tertiary') => `${agent}, ${role} agent`,
  use: 'Use this one',
  used: (title: string) => `“${title}” hands out the work now.`,
  move: (said: string, n: number) => `${said} ${n === 1 ? 'moves' : 'move'} to the one you choose. Private messages stay where they are.`,
  left: (said: string, n: number, agent: string | null, returns: boolean) => `${said} ${n === 1 ? 'stays' : 'stay'} with ${agent ? `${agent}’s conversation` : 'an earlier conversation'}${returns ? `, and ${n === 1 ? 'goes' : 'go'} on when ${agent}’s limit resets` : ''}.`,
  moveTo: (agent: string) => `Move to ${agent}`,
  moved: (said: string, title: string) => `${said} moved to “${title}”.`,
  details: 'What waits',
  takeOver: (out: string) => `${out}, the primary agent, is out of usage. Who takes over until its limit resets?`,
  pick: (agent: string) => `Let ${agent} take over`,
  picked: (agent: string, out: string) => `${agent} is the secondary agent now, and does the work until ${out} is back.`,
  nobody: (out: string) => `No other agent is on this kehikko. Work goes on when ${out}’s limit resets, or add an agent.`,
  active: (ago: string) => `Active ${ago}`,
  untitled: 'Untitled conversation',
} as const
