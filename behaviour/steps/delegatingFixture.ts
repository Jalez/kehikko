import type { Agent } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'

export const ALPHA = 'kehikot.alpha'
export const BETA = 'kehikot.beta'
export const NAME: Record<string, string> = { [ALPHA]: 'Alpha', [BETA]: 'Beta' }
export const AUTH = { epic: 'auth', space: ['auth'] }
export const LOGIN = { epic: 'auth', parts: ['login'], space: ['auth', 'login'] }

export type Item = Parameters<ReturnType<Kehikot['person']['inbox']>['moduleSays']>[2][number]

/** What each module's page says to the Inbox now, by module: it says its whole list each time. */
export const listOf = (w: Kehikot, module: string): Map<string, Item> => {
  const key = `list:${module}`
  if (!w.kept.has(key)) w.kept.set(key, new Map<string, Item>())
  return w.kept.get(key) as Map<string, Item>
}
export const tell = (w: Kehikot, module: string) => w.person.inbox().moduleSays(module, NAME[module]!, [...listOf(w, module).values()])

export const agentOf = (w: Kehikot, session: string): Agent => {
  const agent = w.kept.get(`agent:${session}`)
  if (!agent) throw new Error(`no conversation ${session}`)
  return agent as Agent
}
