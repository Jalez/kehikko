import { endedNoticeText, noticeTools, postedNoticeText, readNoticesText, type NoticeToolDefinition, type NoticeToolName } from 'kehikot-module-protocol'

import { notPlacedAnswer, withProject, type DoorMessageDeps } from '../messages/doorMessages.ts'
import type { Project } from '../projects/projects.ts'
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
export const doorNoticeTools = (): NoticeToolDefinition[] => noticeTools().map(withProject)

export interface DoorNoticeDeps extends Pick<DoorMessageDeps, 'deliverers'> {
  desk: NoticeDesk['door']
}

/** Answer one of the door's notice tools for the conversation `here` is. */
export function answerDoorNotice(
  name: NoticeToolName,
  args: Record<string, unknown>,
  here: Here | null | undefined,
  deps: DoorNoticeDeps,
  session: string | null = null,
  /** The project `project` named (#556); null: the conversation's own. */
  into: Project | null = null,
): { text: string; failed: boolean } {
  if (!deps.desk.isSession(here)) return notPlacedAnswer(args, deps.deliverers(), { tool: 'notices', connected: session !== null })
  const project = into ?? here.project
  /* Every answer names the board it is about: a notice on the wrong project's board is the mistake it shows. */
  const board = `On the notice board of ${project.name} (${project.path}).`
  if (name === 'post_notice') {
    const out = deps.desk.post(here, args, into)
    if (!out.ok) return { text: `Not posted: ${out.why} ${board}`, failed: true }
    return { text: `${postedNoticeText(out.result, out.wants)} ${board}`, failed: out.result.outcome !== 'posted' }
  }
  if (name === 'end_notice') {
    const out = deps.desk.end(here, args, into)
    if (!out.ok) return { text: `Not ended: ${out.why} ${board}`, failed: true }
    return { text: `${endedNoticeText(out.id, out.result)} ${board}`, failed: out.result.outcome !== 'ended' }
  }
  const read = deps.desk.read(here, args.here === true, into)
  return read ? { text: `${readNoticesText(read.board, read.you)}\n${board}`, failed: false } : { text: NOTICES_SAY.off, failed: false }
}
