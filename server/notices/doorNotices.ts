import { endedNoticeText, noticeTools, postedNoticeText, readNoticesText, type NoticeToolDefinition, type NoticeToolName } from 'kehikot-module-protocol'

import { notPlacedAnswer, type DoorMessageDeps } from '../messages/doorMessages.ts'
import type { Here } from '../messages/doorPlaces.ts'
import { NOTICES_SAY } from './notices.ts'
import type { NoticeDesk } from './noticeRoutes.ts'

/**
 * The notice board on the host's own door (protocol 2.114.0): `post_notice`, `end_notice` and
 * `read_notices`, once, for every agent conversation whatever program it runs in, as the protocol words
 * them. The caller is the conversation its place token names (`doorToken`), as it is for the messages; one
 * with no key is told in words how it is placed.
 */

/** The tools as this door lists them: to every caller, whether or not it can use them yet. */
export const doorNoticeTools = (): NoticeToolDefinition[] => noticeTools()

export interface DoorNoticeDeps extends Pick<DoorMessageDeps, 'deliverers'> {
  desk: NoticeDesk['door']
}

/** Answer one of the door's notice tools for the conversation `here` is. */
export function answerDoorNotice(name: NoticeToolName, args: Record<string, unknown>, here: Here | null | undefined, deps: DoorNoticeDeps, session: string | null = null): { text: string; failed: boolean } {
  if (!deps.desk.isSession(here)) return notPlacedAnswer(args, deps.deliverers(), { tool: 'notices', connected: session !== null })
  if (name === 'post_notice') {
    const out = deps.desk.post(here, args)
    if (!out.ok) return { text: `Not posted: ${out.why}`, failed: true }
    return { text: postedNoticeText(out.result, out.wants), failed: out.result.outcome !== 'posted' }
  }
  if (name === 'end_notice') {
    const out = deps.desk.end(here, args)
    if (!out.ok) return { text: `Not ended: ${out.why}`, failed: true }
    return { text: endedNoticeText(out.id, out.result), failed: out.result.outcome !== 'ended' }
  }
  const read = deps.desk.read(here, args.here === true)
  return read ? { text: readNoticesText(read.board, read.you), failed: false } : { text: NOTICES_SAY.off, failed: false }
}
