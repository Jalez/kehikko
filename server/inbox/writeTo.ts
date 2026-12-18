import { agentSessionRefSchema, type AgentSessionRef } from 'kehikot-module-protocol'
import { isMovedQuestion, isReservedId } from '../../src/shared/hostIds.ts'
import { isLive, type Entry } from '../../src/shared/inbox.ts'

/** These are the project's recent message addresses. Copy only the address, never its token or place. */
export function writeTargets(known: readonly AgentSessionRef[]) {
  const keys = new Set(known.map(({ module, session }) => module + '\n' + session))
  return (to: AgentSessionRef): boolean => !isReservedId(to.module) && keys.has(to.module + '\n' + to.session)
}

/** The module's own reported session and a vetted question must agree when both are present. */
export function addressItem(entry: Entry, known: (to: AgentSessionRef) => boolean, relays?: (module: string) => boolean): Entry {
  const moved = isMovedQuestion(entry)
  if (!isLive(entry) || (isReservedId(entry.module) && !moved)) return entry
  const to = entry.question?.to
  if (!to && !entry.session) return entry
  if (to && to.module !== entry.module && !moved && !relays?.(entry.module)) return entry
  if (to && entry.session && (to.module !== entry.module || to.session !== entry.session)) return entry
  const target = agentSessionRefSchema.safeParse(to ?? { module: entry.module, session: entry.session })
  return target.success && known(target.data) ? { ...entry, writeTo: target.data } : entry
}
