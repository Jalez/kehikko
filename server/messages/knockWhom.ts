import { LIMITS } from 'kehikot-module-protocol'

/**
 * Whom a knock on `agent.delivery` is for (protocol 2.162.0, `agentDeliverParams.sessions`).
 *
 * A knock said only `{ project }`, so a delivering module asked the host `messages.read` about every session it runs,
 * and the host checked that module's pass behind every ask: one message to one session, in a module with 19 sessions,
 * was 19 asks with the same answer (#548). A knock now names the sessions a message was for, and the module asks about
 * those alone. A module built before 2.162.0 drops the key and asks about every one, as before.
 */

/** One module a message is for, and the one session of it when it was for one. */
export interface Whom {
  module: string
  session?: string
}

/**
 * Whom a message is for: one session, every session of one module, or every module for a place (undefined). Nobody
 * (`[]`) for the whole project: a message to everyone wakes no session unless the person wrote it (the protocol's
 * `shouldWake`), and the person's own (`say`) knocks every module itself.
 */
export const whomFor = (to: { session?: { module: string; session: string } | null; module?: string | null; place?: unknown } | null | undefined): readonly Whom[] | undefined =>
  to?.session ? [{ module: to.session.module, session: to.session.session }] : to?.module ? [{ module: to.module }] : to?.place ? undefined : []

/** What a project's next knock is for, gathered over its second: per module the sessions named, or null for all of them; null overall for every module. */
export type Gathered = Map<string, Set<string> | null> | null

/** One more message's `whom` gathered into what the next knock is for. */
export function gather(was: Gathered, whom: readonly Whom[] | undefined): Gathered {
  if (was === null || whom === undefined) return null
  const next = new Map(was)
  for (const one of whom) {
    const had = next.get(one.module)
    next.set(one.module, one.session === undefined || had === null ? null : new Set([...(had ?? []), one.session]))
  }
  return next
}

/**
 * For one module: whether messages may be for it, and the sessions to name in its knock (absent: every one, also past
 * what a knock may carry).
 */
export function messagesFor(gathered: Gathered, module: string): { messages: boolean; sessions?: string[] } {
  if (gathered === null) return { messages: true }
  if (!gathered.has(module)) return { messages: false }
  const named = gathered.get(module)
  if (!named || named.size > LIMITS.SESSION_MODULES) return { messages: true }
  return { messages: true, sessions: [...named] }
}

/**
 * One module's knock (`agentDeliverParams`), or null when it is not knocked: `notices` when the board changed and it
 * says the board; the sessions messages are for when named; `sessions: []` on a knock about the board alone.
 */
export function knockBody(project: string, notices: boolean, messages: boolean, whom: Gathered, module: string): { project: string; notices?: true; sessions?: string[] } | null {
  const forIt = messages ? messagesFor(whom, module) : { messages: false }
  if (!forIt.messages && !notices) return null
  const sessions = forIt.messages ? forIt.sessions : []
  return { project, ...(notices ? { notices: true as const } : {}), ...(sessions ? { sessions } : {}) }
}
