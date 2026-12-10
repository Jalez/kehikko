import { messageSayParams, type MessageTo } from 'kehikot-module-protocol'

import { isFor, type AgentMessages, type Reader } from './agentMessages.ts'

/**
 * Who a conversation's own message is for when its `to` names nobody (#665): `send_message` from a
 * session (`messages.send`) and from a conversation outside Kehikot. The ONE rule, for both.
 *
 * - `to` given: as written. The whole project is said on purpose, `{ project: true }`.
 * - No `to`, with `replyTo`: back to whoever sent the message it answers, and to nobody else — its session,
 *   or, for a message no session sent (a module's own, or the person's through a module), that module,
 *   which reads what is sent to it (`messages.mine`) and relays the person. Answering its own message,
 *   a conversation follows up with that message's audience.
 * - No `to` and no `replyTo`: refused in words that say how to address one. Nothing is sent to everyone
 *   by leaving a field out.
 *
 * Why the sender and not the audience of a message sent to a group: an answer is for the one who asked,
 * as Reply is in mail and Reply all is a choice. The others at the place were not asked; widening the
 * answer to them is what `to` is for. A reply to a message sent to the whole project is the case that
 * flooded every session in a project with another space's question, so it is never the default.
 *
 * The message answered has to be one this conversation can read — sent to it or by it — in the project
 * the message goes to: a mistyped id is refused rather than sent to a stranger.
 */

export const REPLY_ADDRESS_SAYS = {
  nobody:
    'It names nobody, so nothing was sent. Say who it is for with to: one session ({"session":{"module":…,"session":…}}, the address read_messages gives each sender), '
    + 'the sessions at a place ({"place":{"space":[ids]}}), every session of a module ({"module":…}), or the whole project ({"project":true}). '
    + 'To answer a message, give its id as replyTo and leave to out: the answer goes to its sender alone.',
  unknown: (id: number) =>
    `#${id} is not a message this conversation was sent or sent itself in this project, so there is nobody to answer and nothing was sent. `
    + 'read_messages lists the ids; or say who it is for with to.',
} as const

/** The address of the one who sent a message: its session, or the module that sent it when no session did. */
function senderOf(message: NonNullable<ReturnType<AgentMessages['one']>>): MessageTo {
  return message.from.session ? { session: { module: message.from.module, session: message.from.session } } : { module: message.from.module }
}

/** Who a conversation's message is for, or why it names nobody (the rule above). */
export function replyAddress(
  messages: Pick<AgentMessages, 'one'>,
  project: number,
  reader: Reader,
  asked: { to?: MessageTo | undefined; replyTo?: number | undefined },
): { to: MessageTo } | { why: string } {
  if (asked.to) return { to: asked.to }
  if (asked.replyTo === undefined) return { why: REPLY_ADDRESS_SAYS.nobody }
  const answered = messages.one(project, asked.replyTo)
  const own = answered !== null && answered.from.module === reader.module && answered.from.session === reader.session
  if (!answered || (!own && !isFor(answered.to, reader))) return { why: REPLY_ADDRESS_SAYS.unknown(asked.replyTo) }
  return { to: own ? answered.to : senderOf(answered) }
}

/**
 * `replyAddress` over a call's params as they came (a conversation outside Kehikot, whose fields are `messages.say`'s):
 * `to` as written while the rest does not parse, so the full parse says what is wrong with it.
 */
export function replyAddressOf(messages: Pick<AgentMessages, 'one'>, project: number, reader: Reader, params: Record<string, unknown>): { to: unknown } | { why: string } {
  const shaped = messageSayParams.innerType().partial({ to: true }).safeParse(params)
  return shaped.success ? replyAddress(messages, project, reader, shaped.data) : { to: params.to }
}
