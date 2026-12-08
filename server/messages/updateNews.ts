import { LIMITS, type AgentMessage } from 'kehikot-module-protocol'

/*
 * The host's word of an update, as a message (#578): who it is from, and what `my_place` says of the
 * last day's. Kept with the messages it is read from, so the door (`mcp/`) and the agents' side
 * (`agents/agentNews.ts`, which says it) read the one spelling.
 */

/** Who the news is from: the host, under an id of its own, read as `⟦Kehikot updated · report #N⟧`. */
export const UPDATED_FROM = { module: 'kehikot.host.updates', name: 'Kehikot updated' } as const

/**
 * What `my_place` says of the updates of the last day, from the messages they were said in (newest
 * first, as `AgentMessages.all` lists them): the same words, for a session that wants them again or
 * started after. Nothing when there were none.
 */
export function newsWords(messages: readonly AgentMessage[], now: number = Date.now()): string {
  const fresh = now - LIMITS.MESSAGES_UNREAD_MS
  const said = messages.filter((one) => one.from.module === UPDATED_FROM.module && one.from.session === null && Date.parse(one.at) >= fresh)
  if (!said.length) return ''
  return `Updated in the last day (each said once as a message under ⟦${UPDATED_FROM.name}⟧):\n${said
    .reverse()
    .map((one) => one.body)
    .join('\n')}`
}
