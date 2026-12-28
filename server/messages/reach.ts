import { toolSeen, type ToolSeen } from './toolReports.ts'
import { OUTSIDE } from '../../src/shared/outside.ts'
import type { Project } from '../projects/projects.ts'
import type { Database } from 'bun:sqlite'
import { isFor, type AgentMessages, type SessionKey } from './agentMessages.ts'
import { knownIn, type KnownSession } from './addresses.ts'

/** What it reads: the record, the sessions heard from, and whether each is in a turn now (`MessageDeps`'). */
export interface ReachDeps {
  db: Database
  messages: Pick<AgentMessages, 'one' | 'shown'> & Partial<Pick<AgentMessages,'claimState'>>
  questionStatus?(project: number, id: number): { open: boolean; said: string } | undefined
  working?(project: number, session: SessionKey): boolean | null
  /** The question a session waits on the person for (`needs-decision`), as the Inbox holds it; null for none (#694). */
  decision?(project: number, session: SessionKey): string | null
}

/** Who a kept message is for and whether each was handed it yet (#557): what `send_message` and `read_messages` say. */
export interface Reach {
  project: Project
  /** When the message was sent (ISO 8601). */
  at: string
  questionStatus?: string
  /**
   * Each session of the project it is for that was heard from lately: handed it yet, whether it is in a turn now, and,
   * for a message to it alone, the question it waits on the person for (#694).
   */
  sessions: { module: string; session: string; shown: boolean; claim?: string; working: boolean | null; decides?: string | null; heard?: number | null; tool?: ToolSeen | null }[]
}

/**
 * Who message `id` is for among the sessions of its project heard from lately, and whether each was handed
 * it yet (#557). The sender is none of them. Null when the message is not kept (any more).
 */
export function reachOf(deps: ReachDeps, project: Project, id: number, sender: SessionKey | null): Reach | null {
  const message = deps.messages.one(project.id, id)
  if (!message) return null
  const shown = (one: SessionKey) => deps.messages.shown(project.id, one, id)
  /* A conversation outside Kehikot is held by its connection, not a token: it is its own one recipient. */
  const outsider = message.to.session?.module === OUTSIDE.module ? message.to.session : null
  if (outsider) return { project, at: message.at, sessions: [{ ...outsider, shown: shown(outsider), working: null }] }
  const isSender = (one: KnownSession) => sender?.module === one.module && sender.session === one.session
  const sessions = knownIn(deps.db, project.uid)
    .filter((one) => !isSender(one) && isFor(message.to, one.reader))
    .map((one) => ({
      module: one.module,
      session: one.session,
      shown: shown(one),
      claim: deps.messages.claimState?.(project.id,one,id),
      working: deps.working?.(project.id, one) ?? null,
      decides: message.to.session ? (deps.decision?.(project.id, one) ?? null) : null,
      /* When it was last heard from: what a message unshown for long says (#965, `unshownSaid`). */
      heard: one.heard,
      tool: toolSeen(deps.db, one.token),
    }))
  const questionStatus = message.kind === 'question' && sender && sender.module === message.from.module && sender.session === message.from.session
    ? deps.questionStatus?.(project.id, id)?.said : undefined
  return { project, at: message.at, sessions, ...(questionStatus ? { questionStatus } : {}) }
}
