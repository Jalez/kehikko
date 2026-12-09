import {
  INBOX_NOTICES_MAX,
  LIMITS,
  inboxNoticeSchema,
  inboxOverlapSchema,
  isModuleIcon,
  noticeIsFor,
  type InboxNotice,
  type InboxNoticesResult,
} from 'kehikot-module-protocol'

import { moduleSaid } from '../shared/hostIds.ts'
import { placePieces, type Namer } from '../shared/activity.ts'
import type { HereAt } from '../shared/inbox.ts'
import type { Acted, BoardRead } from './noticesClient.ts'

/**
 * The project's notice board, answered to the module's page that shows the Inbox (protocol 2.114.0): what
 * the page does for the person. `inboxDoor.ts` holds the press; nothing here is a server method or a tool.
 */
export interface NoticesDoor {
  read(project?: number): Promise<BoardRead | null>
  act(params: unknown, project?: number): Promise<Acted<unknown>>
  write(params: unknown, project?: number): Promise<Acted<unknown>>
  reply(params: unknown, project?: number): Promise<Acted<unknown>>
  use(params: unknown): Promise<Acted<unknown>>
}

export interface NoticeWords {
  /** Where the frame stands; null: another project's board, where nothing is here. */
  at: HereAt | null
  names: Namer
  moduleOf?(module: string): { name?: string | null; icon?: string | null } | null
}

/** `inbox.notices`, from the board as the server answers it: the host's words beside each, every one held to the schema. */
export function noticesSaid(board: BoardRead, words: NoticeWords): InboxNoticesResult {
  const notices: InboxNotice[] = []
  for (const one of board.notices.slice(0, INBOX_NOTICES_MAX)) {
    const { epic, parts, kehikko, space } = one.from.place
    const place = one.from.person ? null : placePieces({ ...(epic ? { epic } : {}), ...(parts.length ? { parts } : {}), ...(kehikko ? { kehikko } : {}), ...(space?.length ? { space } : {}) }, words.names)
    const icon = one.from.person ? null : words.moduleOf?.(one.from.module)?.icon
    const read = inboxNoticeSchema.safeParse({
      ...one,
      here: words.at !== null && noticeIsFor({ to: one.to, from: { ...one.from, session: null } }, { module: '', session: null, place: { epic: words.at.space?.[0] ?? null, parts: [], kehikko: words.at.kehikko ?? null, ...(words.at.space?.length ? { space: [...words.at.space] } : {}) } }),
      ...(place ? { place } : {}),
      ...(isModuleIcon(icon) ? { icon } : {}),
      replies: one.replies === true,
    })
    if (read.success) notices.push(read.data)
    else console.warn(`[inbox] inbox.notices: left out notice ${one.id} — ${read.error.issues[0]?.path.join('.')}: ${read.error.issues[0]?.message}`)
  }
  return {
    rev: board.rev,
    notices,
    overlaps: board.overlaps.slice(0, INBOX_NOTICES_MAX).flatMap((one) => {
      const read = inboxOverlapSchema.safeParse(one)
      return read.success ? [read.data] : []
    }),
    off: board.off
      .filter((id) => id.length > 0 && id.length <= 64)
      .slice(0, 200)
      .map((id) => ({ id, name: moduleSaid(id, words.moduleOf?.(id)?.name).slice(0, LIMITS.TITLE) })),
    ended: board.ended,
  }
}
