import type { AgentMessage } from 'kehikot-module-protocol'

/*
 * The host's word of an update, as a message (#578): who it is from, and how it is known. Kept with the
 * messages it is read from, so the record (`agentMessages.ts`, which holds it back from a session that began
 * after it) and the agents' side (`agents/agentNews.ts`, which says it) read the one spelling.
 */

/** Who the news is from: the host, under an id of its own, read as `⟦Kehikot updated · report #N⟧`. */
export const UPDATED_FROM = { module: 'kehikot.host.updates', name: 'Kehikot updated' } as const

/** Whether a message is the host's word of an update, as it said it (never a session's). */
export const isUpdateNews = (message: AgentMessage): boolean => message.from.module === UPDATED_FROM.module && !message.from.session
