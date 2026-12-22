import { agentMessageSchema, type AgentMessage } from 'kehikot-module-protocol'
import { readOnce } from './messageReads.ts'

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

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** A row read into a message, once per row (`readOnce`, `messageReads.ts`). */
export const toMessage = (row: Row): AgentMessage | null => readOnce(row, readMessage)

function readMessage(row: Row): AgentMessage | null {
  const place = parse(row.from_place) as { epic?: unknown; parts?: unknown; kehikko?: unknown; space?: unknown } | null
  const read = agentMessageSchema.safeParse({
    id: row.id,
    at: new Date(row.at).toISOString(),
    from: {
      module: row.from_module,
      name: row.from_name,
      session: row.from_session || null,
      place: { epic: place?.epic ?? null, parts: Array.isArray(place?.parts) ? place.parts : [], kehikko: place?.kehikko ?? null, space: place?.space ?? undefined },
      person: row.person === 1,
    },
    to: parse(row.to_json),
    thread: row.thread,
    body: row.body,
    kind: row.kind,
    choices: parse(row.choices) ?? [],
    replyTo: row.reply_to,
    once: row.once === 1,
    answers: row.answers ?? null,
    answerItem: row.answer_item ? parse(row.answer_item) : undefined,
  })
  return read.success ? read.data : null
}
