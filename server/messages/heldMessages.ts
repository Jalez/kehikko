import type { AgentMessages } from './agentMessages.ts'

/**
 * The messages between agent sessions, with the sessions the person's Stop holds held apart (protocol 2.128.0): every
 * run a stopped parent space started. Nothing such a session sends is kept — it is told why, as
 * any declined message is — and nothing reaches it, by `messages.read` or by its notes, nor is anything marked read
 * for it; once the person resumes, what waited for it is there. Every reader and writer of the desk goes through
 * this, so no path delivers around it. Who is held is `Orchestration.withheld`'s to say.
 */

export const WITHHELD_SAYS = 'The person stopped the space that started this conversation, and it is held with it: nothing it sends is delivered until they resume it. Nothing was sent.'

export type Withheld = (project: number, module: string, session: string) => boolean

export function heldMessages(messages: AgentMessages, withheld: Withheld): AgentMessages {
  const held = Object.create(messages) as AgentMessages
  held.send = (project, from, ...rest) => (withheld(project, from.module, from.session) ? { ok: false, why: WITHHELD_SAYS } : messages.send(project, from, ...rest))
  held.read = (project, reader, ask) => (withheld(project, reader.module, reader.session) ? { messages: [], unread: 0 } : messages.read(project, reader, ask))
  held.unread = (project, reader) => withheld(project, reader.module, reader.session) ? [] : messages.unread(project, reader)
  held.deliver = (project, reader, most) => (withheld(project, reader.module, reader.session) ? { messages: [], more: 0 } : messages.deliver(project, reader, most))
  return held
}
