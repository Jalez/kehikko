import { noticesReader } from './noticesRead.ts'

import type { InboxNoticeActResult, InboxNoticeReplyResult, InboxNoticeWriteResult, Notice, Overlap } from 'kehikot-module-protocol'

/**
 * The page's side of the notice board's routes (`server/notices/noticeRoutes.ts`, protocol 2.114.0): the
 * board of a project, and the person's acts on it, sent only on their press (`inboxDoor.ts` holds that).
 */

/** The board as the server answers it: each notice, whether its session can be written to, and what is off. */
export interface BoardRead {
  rev: number
  notices: (Notice & { replies?: boolean })[]
  overlaps: (Overlap & { one: { module: string; session: string; name?: string } })[]
  off: string[]
  ended: number
}

export async function fetchNotices(project: number): Promise<BoardRead | null> {
  try {
    const response = await fetch(`/host/notices?project=${project}`)
    const got = response.ok ? ((await response.json()) as Partial<BoardRead> & { ok?: boolean }) : null
    if (!got?.ok || !Array.isArray(got.notices)) return null
    return { rev: got.rev ?? 0, notices: got.notices, overlaps: got.overlaps ?? [], off: got.off ?? [], ended: got.ended ?? 0 }
  } catch {
    return null
  }
}

/** Protocol 2.179.0: the board, read again only when its topic moved or past the safety net (`noticesRead.ts`). */
export const readNotices = noticesReader(fetchNotices, Date.now, (got) => got !== null)

/** What an act came to; `why` when the server was not reached or refused it. */
export type Acted<T> = { ok: true; data: T } | { ok: false; why: string }

async function act<T>(path: string, body: Record<string, unknown>): Promise<Acted<T>> {
  try {
    const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, pressed: true }) })
    const got = (await response.json().catch(() => null)) as { ok?: boolean; data?: T; why?: unknown } | null
    if (got?.ok && got.data !== undefined) return { ok: true, data: got.data }
    return { ok: false, why: typeof got?.why === 'string' ? got.why : 'Nothing was done.' }
  } catch {
    return { ok: false, why: 'Kehikot could not be reached, so nothing was done. Try again in a moment.' }
  }
}

export const postNoticeAct = (project: number, params: unknown) => act<InboxNoticeActResult>('/host/notices/act', { project, params })
export const postNoticeWrite = (project: number, params: unknown) => act<InboxNoticeWriteResult>('/host/notices/write', { project, params })
export const postNoticeReply = (project: number, params: unknown) => act<InboxNoticeReplyResult>('/host/notices/reply', { project, params })
export const postNoticeUse = (params: unknown) => act<{ outcome: 'done' | 'declined'; changed: number; why: string }>('/host/notices/use', { params })
