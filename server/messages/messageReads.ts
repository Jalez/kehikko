import { LIMITS, type AgentMessage } from 'kehikot-module-protocol'

/** A row of `agent_messages`: the columns a message is read from (`ROW`, `messageRow.ts`). */
export type Row = {
  id: number
  at: number
  from_module: string
  from_name: string
  from_session: string
  from_place: string
  to_json: string
  thread: string | null
  body: string
  kind: string
  choices: string
  reply_to: number | null
  person: number
  once: number
  copy_of: number | null
  answers: string | null
  answer_item: string | null
  tell: number
  for_module: string | null
  for_session: string | null
}

/**
 * Each row read into a message once (`readMessage`), by its id, while the row is the same: a row is never changed
 * after it is written (an `update` touches only what is no part of the message, which `ROW` does not read), and `read`
 * and `unread` walk every row a project keeps on every ask: `agentMessageSchema` per row was ~9% of the host's busy time on a person's machine. The row is
 * compared whole on a hit, so another database's row with the same id (tests, a second host) is read afresh.
 * Bounded: the oldest go past `READ_KEPT`.
 */
const READ = new Map<number, { row: Row; message: AgentMessage | null }>()
const READ_KEPT = 2 * LIMITS.MESSAGES_KEPT

/**
 * Column by column, written out: a loop over their names made an unread read ~13 % slower (every row, every ask). A column
 * `Row` gains and this does not compare would hand out a stale message, so `Uncompared` stops the typecheck for it.
 */
type Compared =
  | 'at' | 'body' | 'to_json' | 'from_module' | 'from_session' | 'from_name' | 'from_place' | 'thread' | 'kind' | 'choices'
  | 'reply_to' | 'person' | 'once' | 'copy_of' | 'answers' | 'answer_item' | 'tell' | 'for_module' | 'for_session'
type Uncompared = Exclude<keyof Row, Compared | 'id'>
const sameRow = (one: Pick<Row, Compared | Uncompared>, other: [Uncompared] extends [never] ? Pick<Row, Compared> : never): boolean =>
  one.at === other.at && one.body === other.body && one.to_json === other.to_json &&
  one.from_module === other.from_module && one.from_session === other.from_session && one.from_name === other.from_name && one.from_place === other.from_place &&
  one.thread === other.thread && one.kind === other.kind && one.choices === other.choices && one.reply_to === other.reply_to &&
  one.person === other.person && one.once === other.once && one.copy_of === other.copy_of && one.answers === other.answers && one.answer_item === other.answer_item &&
  one.tell === other.tell && one.for_module === other.for_module && one.for_session === other.for_session

export function readOnce(row: Row, readMessage: (row: Row) => AgentMessage | null): AgentMessage | null {
  const kept = READ.get(row.id)
  if (kept && sameRow(kept.row, row)) return kept.message
  const message = readMessage(row)
  READ.set(row.id, { row: { ...row }, message })
  if (READ.size > READ_KEPT) READ.delete(READ.keys().next().value!)
  return message
}

