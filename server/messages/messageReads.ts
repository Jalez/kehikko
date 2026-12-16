import { LIMITS, type AgentMessage } from 'kehikot-module-protocol'

/** A row of `agent_messages`, as `agentMessages.ts` reads it: its id and its columns, every one a plain value. */
type Row = { id: number } & Record<string, string | number | null>

/**
 * Each row read into a message once (`readMessage`), by its id, while the row is the same: a row is never changed
 * after it is written (there is no `update` of this table), and `read` and `unread` walk every row a project keeps
 * on every ask: `agentMessageSchema` per row was ~9% of the host's busy time on a person's machine. The row is
 * compared whole on a hit, so another database's row with the same id (tests, a second host) is read afresh.
 * Bounded: the oldest go past `READ_KEPT`.
 */
const READ = new Map<number, { row: Row; message: AgentMessage | null }>()
const READ_KEPT = 2 * LIMITS.MESSAGES_KEPT

const sameRow = (one: Row, other: Row): boolean => {
  for (const key in one) if (one[key] !== other[key]) return false
  return true
}

export function readOnce<R extends Row>(row: R, readMessage: (row: R) => AgentMessage | null): AgentMessage | null {
  const kept = READ.get(row.id)
  if (kept && sameRow(kept.row, row)) return kept.message
  const message = readMessage(row)
  READ.set(row.id, { row: { ...row }, message })
  if (READ.size > READ_KEPT) READ.delete(READ.keys().next().value!)
  return message
}

