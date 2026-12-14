import { EPIC_SLUG, LIMITS } from 'kehikot-module-protocol'

import { pageId } from './pageId.ts'
import { settingsOrderIn, type SettingsOrder } from '../shared/settingsJump.ts'
import { inboxOrderIn, type InboxOrder } from '../shared/inboxLine.ts'

/**
 * Where an agent asked to jump the view, as the server hands it to the page on
 * screen. Anything absent is "stay where you are". `id` comes back with the
 * answer, through `answerPress`.
 */
export interface JumpOrder extends Partial<SettingsOrder>, Partial<InboxOrder> {
  id: string
  project?: number
  kehikko?: string
  epic?: string
  parts?: string[]
  /** The space by its path of ids, when it is deeper than epic and parts say (protocol 2.89.0); its first id is `epic`. */
  space?: string[]
  step?: number
  title?: string
}

/** A jump order off the stream, or `null` for anything that is not one — and for one addressed to another page. */
export function jumpOrderIn(value: unknown, page: string = pageId()): JumpOrder | null {
  if (typeof value !== 'object' || value === null) return null
  const said = value as Record<string, unknown>
  if (said.page !== page) return null
  if (typeof said.id !== 'string' || !said.id || said.id.length > 64) return null
  if (said.project !== undefined && (typeof said.project !== 'number' || !Number.isInteger(said.project) || said.project <= 0)) return null
  if (said.kehikko !== undefined && (typeof said.kehikko !== 'string' || !said.kehikko || said.kehikko.length > 64)) return null
  if (said.epic !== undefined && (typeof said.epic !== 'string' || !EPIC_SLUG.test(said.epic))) return null
  if (said.parts !== undefined && (!Array.isArray(said.parts) || said.parts.length > 64 || !said.parts.every((one) => typeof one === 'string' && one.length > 0 && one.length <= 64))) return null
  if (said.space !== undefined && (!Array.isArray(said.space) || said.space.length > 32 || said.space[0] !== said.epic || !said.space.every((one) => typeof one === 'string' && EPIC_SLUG.test(one)))) return null
  if (said.step !== undefined && (typeof said.step !== 'number' || !Number.isInteger(said.step) || said.step < 1 || said.step > 999)) return null
  const title = typeof said.title === 'string' && said.title.trim() && said.title.length <= LIMITS.TITLE ? said.title.trim() : undefined
  return {
    id: said.id,
    ...(said.project !== undefined ? { project: said.project as number } : {}),
    ...(said.kehikko !== undefined ? { kehikko: said.kehikko as string } : {}),
    ...(said.epic !== undefined ? { epic: said.epic as string } : {}),
    ...(said.parts !== undefined ? { parts: [...new Set(said.parts as string[])] } : {}),
    ...(said.space !== undefined ? { space: [...(said.space as string[])] } : {}),
    ...(said.step !== undefined ? { step: said.step as number } : {}),
    ...(title ? { title } : {}), ...settingsOrderIn(said.settings), ...inboxOrderIn(said.inbox),
  }
}
