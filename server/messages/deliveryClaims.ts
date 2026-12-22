import type { Database } from 'bun:sqlite'
import { z } from 'zod'
import { LIMITS, shouldWake, messageReadParams, messageReadResult, type AgentMessage } from 'kehikot-module-protocol'
import type { AgentMessages, Reader } from './agentMessages.ts'

type Dependencies = {
  db: Database
  messages: AgentMessages
  eligible(project: number, message: AgentMessage, reader: Reader, preview: boolean): boolean
  changed(project: number): void
}

// Accept the optional 2.215 fields while the host still builds with 2.214.
const deliverySchema = z.union([
  z.object({ action: z.literal('preview'), after: z.number().int().nonnegative().optional() }),
  z.object({ action: z.literal('claim'), filtered: z.literal(true).optional(), ids: z.array(z.number().int().positive()).min(1).max(LIMITS.MESSAGES_READ) }),
  z.object({ action: z.enum(['submitted', 'unknown', 'rejected']), claim: z.string().min(1).max(256) }),
])
export const readWithDelivery = messageReadParams.extend({ delivery: deliverySchema.optional() })
export const resultWithDelivery = messageReadResult.extend({
  delivery: z.object({ supported: z.literal(true), claim: z.string().max(256).optional() }).optional(),
})
export type DeliveryRequest = z.infer<typeof deliverySchema>

// A claim is the last safe point before the provider may write. Losing its
// response or losing the provider after this point must never release the ids.
export function deliveryClaims({ db, messages, eligible, changed }: Dependencies) {
  const put = db.query(`insert into agent_delivery_claims(project,module,session,message,claim,state,attempt)
    values (?,?,?,?,?,'claimed',1)
    on conflict(project,module,session,message) do update set claim=excluded.claim,state='claimed',attempt=attempt+1
    where state='rejected' and attempt<2`)
  const finish = db.query(`update agent_delivery_claims set state=case when ?='rejected' and attempt>=2 then 'exhausted' else ? end
    where project=? and module=? and session=? and claim=? and state='claimed'`)
  const empty = { messages: [] as AgentMessage[], unread: 0, delivery: { supported: true as const } }
  const run = db.transaction((project: number, reader: Reader, delivery: DeliveryRequest, limit: number) => {
    const { module, session } = reader
    if (delivery.action !== 'preview' && delivery.action !== 'claim') {
      const { action, claim } = delivery
      if (action !== 'submitted' && action !== 'unknown' && action !== 'rejected') return empty
      const result = finish.run(action, action, project, module, session, claim)
      return result.changes ? { ...empty, delivery: { supported: true as const, claim } } : empty
    }
    const you = { module, session, place: { epic: reader.epic, parts: reader.parts ?? [], kehikko: reader.kehikko } }
    const after = delivery.action === 'preview' ? (delivery.after ?? 0) : 0
    const waiting = messages
      .unread(project, reader)
      .filter((m) => m.id > after && shouldWake(m, you) && eligible(project, m, reader, delivery.action === 'preview'))
    if (delivery.action === 'preview') return { ...empty, messages: waiting.slice(0, limit), unread: waiting.length }
    const ids = delivery.ids
    const requested = new Set(ids)
    const batch = delivery.filtered ? waiting.filter((m) => requested.has(m.id)) : waiting.slice(0, ids.length)
    if (!ids.length || ids.length > limit || ids.some((id, i) => batch[i]?.id !== id)) return empty
    const claim = crypto.randomUUID()
    for (const id of ids) {
      if (!put.run(project, module, session, id, claim).changes) throw Error('Delivery already claimed')
    }
    return { messages: batch, unread: waiting.length - ids.length, delivery: { supported: true as const, claim } }
  })
  function read(project: number, reader: Reader, delivery: DeliveryRequest, limit: number = LIMITS.MESSAGES_READ) {
    const result = run.immediate(project, reader, delivery, limit)
    if ('claim' in result.delivery) changed(project)
    return result
  }
  return { read }
}
